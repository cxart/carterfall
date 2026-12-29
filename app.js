import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getDatabase, ref, onValue, set, update, remove, push, onDisconnect, serverTimestamp,
  runTransaction, query, limitToLast, get, goOnline, off,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { firebaseConfig } from "./firebase-config.js";
import { WORD_LISTS } from "./words.js";

const MAX_PLAYERS = 16;
const BOARD_SIZE = 12;
const RECENT_MS = 3 * 60 * 1000;   // offline players seen this recently still get dealt in
const TIMER_MS = 60 * 1000;
const ROOT = "carterfall/rooms";

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

const $ = id => document.getElementById(id);

// ---------- helpers ----------
const keyOf = s => s.trim().toLowerCase().replace(/[.#$\[\]\/\s]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function hashStr(s) {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffle(arr, rand = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------- state ----------
let serverOffset = 0;
const now = () => Date.now() + serverOffset;
onValue(ref(db, ".info/serverTimeOffset"), s => { serverOffset = s.val() || 0; });

const S = {
  room: null, pid: null, name: null, joined: false, leaving: false,
  players: {}, conns: {}, game: null, timer: null, chat: [],
  crossed: {}, marks: {}, kickArm: null, unsubs: [], connKey: null,
};

// ---------- connection banner ----------
let connTimer = null, everConnected = false;
onValue(ref(db, ".info/connected"), s => {
  const ok = s.val() === true;
  clearTimeout(connTimer);
  if (ok) { everConnected = true; $("conn-banner").classList.add("hidden"); if (S.joined) registerPresence(); }
  else connTimer = setTimeout(() => { if (everConnected && S.joined) $("conn-banner").classList.remove("hidden"); }, 1500);
});
document.addEventListener("visibilitychange", () => { if (!document.hidden) goOnline(db); });
window.addEventListener("online", () => goOnline(db));

// ---------- setup UI ----------
const rulesHTML = `
<ul>
  <li>Two secret teams. Each team gets a different word from the same 12-word board.</li>
  <li>Talk. Find your teammates without giving your word away.</li>
  <li>To win: name your whole team, then start the timer (correct when it ends = win), or guess the other team's word (ends the round right away).</li>
</ul>`;
$("rules-text-1").innerHTML = rulesHTML;
$("rules-text-2").innerHTML = rulesHTML;

const roomFromHash = () => decodeURIComponent(location.hash.slice(1));
$("room-input").value = roomFromHash() || "";
$("name-input").value = localStorage.getItem("cf_name") || "";

$("join-btn").onclick = () => tryJoin(false);
for (const id of ["room-input", "name-input"]) $(id).addEventListener("keydown", e => { if (e.key === "Enter") tryJoin(false); });

window.addEventListener("hashchange", () => {
  const r = keyOf(roomFromHash());
  if (S.joined && r && r !== S.room) { leave(false).then(() => { $("room-input").value = roomFromHash(); tryJoin(true); }); }
});

// auto-rejoin after refresh
const saved = JSON.parse(sessionStorage.getItem("cf_session") || "null");
if (saved && keyOf(roomFromHash()) === saved.room) { $("name-input").value = saved.name; tryJoin(true); }

// ---------- join / leave ----------
async function tryJoin(force) {
  const roomRaw = $("room-input").value.trim();
  const name = $("name-input").value.trim().slice(0, 24);
  const room = keyOf(roomRaw), pid = keyOf(name);
  const warn = $("join-warning");
  warn.classList.add("hidden");
  if (!room) return showWarn("Pick a room name.");
  if (!pid) return showWarn("Enter your name.");
  $("join-btn").disabled = true;
  try {
    const snap = await get(ref(db, `${ROOT}/${room}`));
    const data = snap.val() || {};
    const players = Object.fromEntries(Object.entries(data.players || {}).filter(([, v]) => v && v.name));
    const conns = data.conns || {};
    if (!players[pid] && Object.keys(players).length >= MAX_PLAYERS) {
      return showWarn(`Room is full (${MAX_PLAYERS}).`);
    }
    if (!force && conns[pid] && Object.keys(conns[pid]).length) {
      warn.innerHTML = `<b>${esc(players[pid]?.name || name)}</b> is already here. Is that you?<br>
        <button id="force-join" class="primary">Yes</button><button id="pick-other">No</button>`;
      warn.classList.remove("hidden");
      $("force-join").onclick = () => tryJoin(true);
      $("pick-other").onclick = () => { warn.classList.add("hidden"); $("name-input").focus(); };
      return;
    }
    await enter(room, roomRaw, pid, name, !!players[pid]);
  } catch (e) {
    console.error(e);
    showWarn("Can't connect. Try again.");
  } finally {
    $("join-btn").disabled = false;
  }
  function showWarn(t) { warn.textContent = t; warn.classList.remove("hidden"); }
}

async function enter(room, roomRaw, pid, name, existed) {
  Object.assign(S, { room, pid, name, joined: true, leaving: false, crossed: {}, marks: {} });
  localStorage.setItem("cf_name", name);
  sessionStorage.setItem("cf_session", JSON.stringify({ room, name }));
  if (keyOf(roomFromHash()) !== room) history.replaceState(null, "", "#" + encodeURIComponent(roomRaw || room));
  const pRef = ref(db, `${ROOT}/${room}/players/${pid}`);
  await update(pRef, existed ? { name, seen: serverTimestamp() } : { name, joined: serverTimestamp(), seen: serverTimestamp() });
  registerPresence();
  if (!existed) sysChat(`${name} joined`);
  listen();
  $("join-screen").classList.add("hidden");
  $("game-screen").classList.remove("hidden");
  $("room-label").innerHTML = `<b>${esc(roomRaw || room)}</b>`;
}

function registerPresence() {
  if (!S.joined) return;
  const base = `${ROOT}/${S.room}`;
  if (S.connKey) remove(ref(db, `${base}/conns/${S.pid}/${S.connKey}`)).catch(() => {});
  const c = push(ref(db, `${base}/conns/${S.pid}`));
  S.connKey = c.key;
  onDisconnect(c).remove();
  if (S.players[S.pid] || !S.seenSelf) onDisconnect(ref(db, `${base}/players/${S.pid}/seen`)).set(serverTimestamp());
  set(c, true);
}

function listen() {
  stopListening();
  const base = `${ROOT}/${S.room}`;
  const sub = (path, fn) => { const r = ref(db, `${base}/${path}`); onValue(r, fn); S.unsubs.push(() => off(r)); };
  sub("players", s => {
    S.players = Object.fromEntries(Object.entries(s.val() || {}).filter(([, v]) => v && v.name));
    if (S.joined && !S.leaving && !S.players[S.pid] && S.seenSelf) {
      S.seenSelf = false;
      onDisconnect(ref(db, `${base}/players/${S.pid}/seen`)).cancel();
      $("kicked").classList.remove("hidden");
    }
    if (S.players[S.pid]) S.seenSelf = true;
    render();
  });
  sub("conns", s => { S.conns = s.val() || {}; render(); });
  sub("game", s => { S.game = s.val(); render(); });
  sub("timer", s => { S.timer = s.val(); render(); });
}
function stopListening() { S.unsubs.forEach(f => f()); S.unsubs = []; }

async function leave(removeSeat) {
  if (!S.joined) return;
  S.leaving = true;
  const base = `${ROOT}/${S.room}`;
  stopListening();
  try {
    if (S.connKey) { await onDisconnect(ref(db, `${base}/conns/${S.pid}/${S.connKey}`)).cancel(); await remove(ref(db, `${base}/conns/${S.pid}/${S.connKey}`)); }
    await onDisconnect(ref(db, `${base}/players/${S.pid}/seen`)).cancel();
    if (removeSeat) { await remove(ref(db, `${base}/players/${S.pid}`)); sysChat(`${S.name} left`, base); }
  } catch (e) { console.error(e); }
  Object.assign(S, { joined: false, connKey: null, seenSelf: false, players: {}, conns: {}, game: null, timer: null, chat: [] });
  sessionStorage.removeItem("cf_session");
}

$("leave-btn").onclick = async () => {
  await leave(true);
  $("game-screen").classList.add("hidden");
  $("join-screen").classList.remove("hidden");
  $("room-label").textContent = "";
};
$("rejoin-btn").onclick = async () => {
  $("kicked").classList.add("hidden");
  const roomRaw = roomFromHash() || S.room;
  const { room, pid, name } = S;
  S.seenSelf = false;
  await update(ref(db, `${ROOT}/${room}/players/${pid}`), { name, joined: serverTimestamp(), seen: serverTimestamp() });
  registerPresence();
  sysChat(`${name} rejoined`);
};
$("copy-link-btn").onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); $("copy-link-btn").textContent = "Copied!"; }
  catch { prompt("Copy this link:", location.href); }
  setTimeout(() => { $("copy-link-btn").textContent = "Copy link"; }, 1500);
};

// ---------- game actions ----------
const isOnline = pid => !!(S.conns[pid] && Object.keys(S.conns[pid]).length);
const isRecent = pid => isOnline(pid) || (S.players[pid]?.seen && now() - S.players[pid].seen < RECENT_MS);

$("deal-btn").onclick = async () => {
  const listKey = "everyday";
  const size = BOARD_SIZE;
  const list = WORD_LISTS[listKey].words;
  const eligible = Object.keys(S.players).filter(isRecent).slice(0, MAX_PLAYERS);
  if (!eligible.includes(S.pid)) eligible.push(S.pid);
  $("deal-btn").disabled = true;
  try {
    const res = await runTransaction(ref(db, `${ROOT}/${S.room}/game`), cur => {
      if (cur && cur.round && now() - cur.round.at < 2500) return; // someone just dealt; don't double-deal
      const words = shuffle(list).slice(0, size);
      const order = shuffle(eligible);
      const half = Math.ceil(order.length / 2);
      const swap = Math.random() < 0.5;
      const assign = {}, names = {};
      order.forEach((p, i) => { assign[p] = ((i < half) !== swap) ? 0 : 1; names[p] = S.players[p]?.name || p; });
      return {
        round: { n: ((cur && cur.round && cur.round.n) || 0) + 1, list: listKey, words, teamWords: [words[0], words[1]], assign, names, at: now(), by: S.name },
        last: (cur && cur.round) || null,
      };
    });
    if (res.committed) {
      await remove(ref(db, `${ROOT}/${S.room}/timer`));
      sysChat(`${S.name} started round ${res.snapshot.val().round.n}`);
    }
  } catch (e) { console.error(e); }
  finally { setTimeout(() => { $("deal-btn").disabled = false; }, 800); }
};

$("timer-btn").onclick = async () => {
  const t = S.timer;
  if (t && t.endsAt > now()) {
    await remove(ref(db, `${ROOT}/${S.room}/timer`));
    sysChat(`${S.name} cancelled the timer`);
  } else {
    await set(ref(db, `${ROOT}/${S.room}/timer`), { endsAt: now() + TIMER_MS, by: S.name });
    sysChat(`${S.name} started the 1-minute timer`);
  }
};

function sysChat() {}

// ---------- rendering ----------
function render() {
  if (!S.joined) return;
  const round = S.game && S.game.round;
  const myTeam = round && round.assign ? round.assign[S.pid] : undefined;
  const inRound = myTeam === 0 || myTeam === 1;

  // word
  if (!round) {
    $("my-word").textContent = "—";
    $("round-meta").textContent = "";
  } else if (inRound) {
    $("my-word").textContent = round.teamWords[myTeam];
    $("round-meta").textContent = `Round ${round.n}`;
  } else {
    $("my-word").textContent = "—";
    $("round-meta").textContent = "You're in next round";
  }

  // board
  const board = $("board");
  if (round) {
    const order = shuffle(round.words, rng(hashStr(`${S.pid}|${round.n}|${round.at}`)));
    const crossed = S.crossed[round.n] || (S.crossed[round.n] = {});
    const mine = inRound ? round.teamWords[myTeam] : null;
    const html = order.map(w => `<div class="word${w === mine ? " mine" : ""}${crossed[w] ? " crossed" : ""}" data-w="${esc(w)}">${esc(w)}</div>`).join("");
    if (board.dataset.html !== html) { board.innerHTML = html; board.dataset.html = html; }
  } else if (board.innerHTML) { board.innerHTML = ""; board.dataset.html = ""; }

  // players
  const ids = Object.keys(S.players).sort((a, b) => (S.players[a].joined || 0) - (S.players[b].joined || 0));
  $("player-count").textContent = `(${ids.length}/${MAX_PLAYERS})`;
  const marks = round ? (S.marks[round.n] || (S.marks[round.n] = {})) : {};
  $("players").innerHTML = ids.map(p => {
    const pl = S.players[p];
    const on = isOnline(p);
    const tag = round && !(round.assign && p in round.assign) ? `<span class="tag">next</span>` : "";
    const m = marks[p];
    const markHTML = p === S.pid ? `<span class="mark"></span>` : `<span class="mark ${m || ""}">${m === "same" ? "✓" : m === "diff" ? "✗" : ""}</span>`;
    const kick = p === S.pid ? "" : `<button class="kick${S.kickArm === p ? " confirm" : ""}" data-kick="${esc(p)}">${S.kickArm === p ? "Remove?" : "×"}</button>`;
    return `<li><span class="dot${on ? "" : " off"}" title="${on ? "connected" : "disconnected"}"></span>${markHTML}<span class="pname${p === S.pid ? " me" : ""}" data-p="${esc(p)}">${esc(pl.name)}${p === S.pid ? " (you)" : ""}</span>${tag}${kick}</li>`;
  }).join("");

  // last round
  const last = S.game && S.game.last;
  if (last && last.assign) {
    const teams = [[], []];
    for (const [p, t] of Object.entries(last.assign)) teams[t].push(last.names?.[p] || p);
    $("last-round").innerHTML = `<h2>Last round</h2><div class="teams">
      <div class="team a"><div class="tw">${esc(last.teamWords[0])}</div><div class="tn">${teams[0].map(esc).join(", ")}</div></div>
      <div class="team b"><div class="tw">${esc(last.teamWords[1])}</div><div class="tn">${teams[1].map(esc).join(", ")}</div></div></div>`;
    $("last-round").classList.remove("hidden");
  } else $("last-round").classList.add("hidden");

  renderTimer();
}

function renderTimer() {
  const t = S.timer, el = $("timer");
  if (!t) { el.textContent = ""; el.classList.remove("done"); $("timer-btn").textContent = "Timer"; return; }
  const left = t.endsAt - now();
  if (left > 0) {
    const s = Math.ceil(left / 1000);
    el.textContent = `0:${String(s).padStart(2, "0")}`;
    el.classList.remove("done");
    $("timer-btn").textContent = "Stop timer";
  } else {
    el.textContent = "Time's up!";
    el.classList.add("done");
    $("timer-btn").textContent = "Timer";
  }
}
setInterval(() => { if (S.joined) renderTimer(); }, 250);


// ---------- clicks ----------
$("board").addEventListener("click", e => {
  const w = e.target.closest(".word")?.dataset.w;
  const round = S.game && S.game.round;
  if (!w || !round) return;
  const c = S.crossed[round.n] || (S.crossed[round.n] = {});
  c[w] = !c[w];
  render();
});
$("players").addEventListener("click", e => {
  const k = e.target.closest("[data-kick]")?.dataset.kick;
  if (k) {
    if (S.kickArm === k) {
      const nm = S.players[k]?.name || k;
      S.kickArm = null;
      remove(ref(db, `${ROOT}/${S.room}/players/${k}`));
      remove(ref(db, `${ROOT}/${S.room}/conns/${k}`));
      sysChat(`${S.name} removed ${nm}`);
    } else {
      S.kickArm = k;
      setTimeout(() => { if (S.kickArm === k) { S.kickArm = null; render(); } }, 3000);
    }
    render();
    return;
  }
  const p = e.target.closest("[data-p]")?.dataset.p;
  const round = S.game && S.game.round;
  if (p && p !== S.pid && round) {
    const m = S.marks[round.n] || (S.marks[round.n] = {});
    m[p] = m[p] === "same" ? "diff" : m[p] === "diff" ? undefined : "same";
    render();
  }
});
