import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getDatabase, ref, onValue, set, update, remove, push, onDisconnect, serverTimestamp,
  runTransaction, query, limitToLast, get, goOnline, off,
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { firebaseConfig } from "./firebase-config.js";
import { drawBoard } from "./words.js";

const MAX_PLAYERS = 16;
const BOARD_SIZE = 12;
const RECENT_MS = 3 * 60 * 1000;   // offline players seen this recently still get dealt in
const DEBATE_MS = 90 * 1000;
const VOTE_MS = 30 * 1000;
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
  players: {}, conns: {}, game: null, chat: [],
  crossed: {}, marks: {}, kickArm: null, claim: null, votes: {}, picking: null, unsubs: [], connKey: null,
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
  <li>When you think you know two teammates, press <b>Clap</b> and pick them.</li>
  <li>Everyone else gets 90 seconds to debate what your team's word is, then 30 seconds to vote for it on the board.</li>
</ul>`;
$("rules-text-1").innerHTML = rulesHTML;
$("rules-text-2").innerHTML = rulesHTML;

// ?room=xyz opens a private room (used for testing); everyone else gets "main".
const ROOM = keyOf(new URLSearchParams(location.search).get("room") || "") || "main";
$("name-input").value = localStorage.getItem("cf_name") || "";

$("join-btn").onclick = () => tryJoin(false);
$("name-input").addEventListener("keydown", e => { if (e.key === "Enter") tryJoin(false); });


// auto-rejoin after refresh
const saved = JSON.parse(sessionStorage.getItem("cf_session") || "null");
if (saved && saved.room === ROOM) { $("name-input").value = saved.name; tryJoin(true); }

// ---------- join / leave ----------
async function tryJoin(force) {
  const roomRaw = ROOM;
  const name = $("name-input").value.trim().slice(0, 24);
  const room = keyOf(roomRaw), pid = keyOf(name);
  const warn = $("join-warning");
  warn.classList.add("hidden");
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
  if (location.hash) history.replaceState(null, "", location.pathname);
  const pRef = ref(db, `${ROOT}/${room}/players/${pid}`);
  await update(pRef, existed ? { name, seen: serverTimestamp() } : { name, joined: serverTimestamp(), seen: serverTimestamp() });
  registerPresence();
  if (!existed) sysChat(`${name} joined`);
  listen();
  $("join-screen").classList.add("hidden");
  $("game-screen").classList.remove("hidden");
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
  sub("claim", s => { S.claim = s.val(); render(); });
  sub("votes", s => { S.votes = s.val() || {}; render(); });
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
  Object.assign(S, { joined: false, connKey: null, seenSelf: false, players: {}, conns: {}, game: null, chat: [] });
  sessionStorage.removeItem("cf_session");
}

$("leave-btn").onclick = async () => {
  await leave(true);
  $("game-screen").classList.add("hidden");
  $("join-screen").classList.remove("hidden");
};
$("rejoin-btn").onclick = async () => {
  $("kicked").classList.add("hidden");
  const { room, pid, name } = S;
  S.seenSelf = false;
  await update(ref(db, `${ROOT}/${room}/players/${pid}`), { name, joined: serverTimestamp(), seen: serverTimestamp() });
  registerPresence();
  sysChat(`${name} rejoined`);
};
$("copy-link-btn").onclick = async () => {
  try { await navigator.clipboard.writeText(location.origin + location.pathname); $("copy-link-btn").textContent = "Copied!"; }
  catch { prompt("Copy this link:", location.origin + location.pathname); }
  setTimeout(() => { $("copy-link-btn").textContent = "Copy link"; }, 1500);
};

// ---------- game actions ----------
const isOnline = pid => !!(S.conns[pid] && Object.keys(S.conns[pid]).length);
const isRecent = pid => isOnline(pid) || (S.players[pid]?.seen && now() - S.players[pid].seen < RECENT_MS);

$("deal-btn").onclick = async () => {
  const listKey = "brysbaert";
  const size = BOARD_SIZE;
  const eligible = Object.keys(S.players).filter(isRecent).slice(0, MAX_PLAYERS);
  if (!eligible.includes(S.pid)) eligible.push(S.pid);
  $("deal-btn").disabled = true;
  try {
    const res = await runTransaction(ref(db, `${ROOT}/${S.room}/game`), cur => {
      if (cur && cur.round && now() - cur.round.at < 2500) return; // someone just dealt; don't double-deal
      const words = shuffle(drawBoard(size)); // team words = first two after shuffling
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
      S.picking = null;
      await Promise.all([remove(ref(db, `${ROOT}/${S.room}/claim`)), remove(ref(db, `${ROOT}/${S.room}/votes`))]);
      sysChat(`${S.name} started round ${res.snapshot.val().round.n}`);
    }
  } catch (e) { console.error(e); }
  finally { setTimeout(() => { $("deal-btn").disabled = false; }, 800); }
};

// ---------- clap / debate / vote ----------
function claimState() {
  const round = S.game && S.game.round;
  const c = S.claim;
  if (!round || !c || c.round !== round.n) return null;
  const voters = Object.keys(round.assign).filter(p => p !== c.by && !(c.mates || []).includes(p));
  const votes = {};
  for (const [p, v] of Object.entries(S.votes)) if (v && v.r === round.n && voters.includes(p)) votes[p] = v.w;
  const allVoted = voters.length > 0 && voters.every(p => votes[p]);
  const t = now();
  const phase = t < c.debateEnds ? "debate" : (t < c.voteEnds && !allVoted) ? "vote" : "done";
  return { round, c, voters, votes, phase, left: Math.max(0, (phase === "debate" ? c.debateEnds : c.voteEnds) - t) };
}

$("clap-btn").onclick = () => {
  const round = S.game && S.game.round;
  if (!round || claimState()) return;
  S.picking = S.picking ? null : [];
  render();
};

async function submitClap() {
  const round = S.game && S.game.round;
  const mates = S.picking;
  if (!round || !mates || mates.length !== 2) return;
  S.picking = null;
  const res = await runTransaction(ref(db, `${ROOT}/${S.room}/claim`), cur => {
    if (cur && cur.round === round.n) return; // someone already clapped this round
    const t = now();
    return { round: round.n, by: S.pid, mates, debateEnds: t + DEBATE_MS, voteEnds: t + DEBATE_MS + VOTE_MS };
  });
  if (res.committed) await remove(ref(db, `${ROOT}/${S.room}/votes`));
  render();
}

function skipToVote() {
  const st = claimState();
  if (!st || st.phase !== "debate") return;
  const t = now();
  update(ref(db, `${ROOT}/${S.room}/claim`), { debateEnds: t, voteEnds: t + VOTE_MS });
}

const nm = p => esc(S.game?.round?.names?.[p] || S.players[p]?.name || p);
const clock = ms => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

function renderClaim() {
  const el = $("claim");
  const st = claimState();
  const round = S.game && S.game.round;
  const amIn = round && round.assign && S.pid in round.assign;
  $("clap-btn").disabled = !round || !amIn || !!st;
  $("clap-btn").textContent = S.picking ? "Cancel" : "👏 Clap";

  if (S.picking && !st) {
    el.classList.remove("hidden");
    el.innerHTML = `<div class="claim-title">Tap 2 teammates in the player list (${S.picking.length}/2)</div>
      <div class="claim-sub">${S.picking.map(nm).join(" & ") || "&nbsp;"}</div>
      <button id="confirm-clap" class="primary" ${S.picking.length === 2 ? "" : "disabled"}>Clap with them</button>`;
    $("confirm-clap").onclick = submitClap;
    return "pick" + S.picking.join();
  }
  if (!st) { el.classList.add("hidden"); el.innerHTML = ""; return "none"; }

  const { c, voters, votes, phase, left } = st;
  const trio = [c.by, ...(c.mates || [])];
  const isVoter = voters.includes(S.pid);
  const who = `<b>${nm(c.by)}</b> clapped with <b>${nm(c.mates[0])}</b> & <b>${nm(c.mates[1])}</b>`;
  el.classList.remove("hidden");
  if (phase === "debate") {
    el.innerHTML = `<div class="claim-sub">${who}</div>
      <div class="claim-title">Debate <span class="clock">${clock(left)}</span></div>
      <div class="claim-sub">${isVoter ? "What is their word?" : "Everyone else is debating your word."}</div>
      <button id="skip-vote">Vote now</button>`;
    $("skip-vote").onclick = skipToVote;
  } else if (phase === "vote") {
    const n = Object.keys(votes).length;
    el.innerHTML = `<div class="claim-sub">${who}</div>
      <div class="claim-title">Vote <span class="clock">${clock(left)}</span></div>
      <div class="claim-sub">${isVoter ? (votes[S.pid] ? `You voted <b>${esc(votes[S.pid])}</b>. Tap another word to change.` : "Tap their word on the board.") : "Everyone else is voting."} · ${n}/${voters.length} voted</div>`;
  } else {
    const round = st.round;
    const team = round.assign[c.by];
    const theirWord = round.teamWords[team];
    const right = trio.every(p => round.assign[p] === team);
    const tally = {};
    Object.values(votes).forEach(w => { tally[w] = (tally[w] || 0) + 1; });
    const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
    const top = sorted.length ? sorted[0][1] : 0;
    const winners = sorted.filter(([, k]) => k === top).map(([w]) => w);
    const teams = [[], []];
    Object.entries(round.assign).forEach(([p, t]) => teams[t].push(nm(p)));
    el.innerHTML = `<div class="claim-sub">${who}</div>
      <div class="result-row"><span>Clap</span><b class="${right ? "good" : "bad"}">${right ? "✓ all 3 on the same team" : "✗ not all on the same team"}</b></div>
      <div class="result-row"><span>Their word</span><b>${esc(theirWord)}</b></div>
      <div class="result-row"><span>Vote</span><b class="${winners.length === 1 && winners[0] === theirWord ? "good" : "bad"}">${sorted.length ? winners.map(esc).join(" / ") + ` (${top})` : "no votes"}</b></div>
      <div class="tally">${sorted.map(([w, k]) => `<span>${esc(w)} ${k}</span>`).join("") }</div>
      <div class="teams">
        <div class="team"><div class="tw">${esc(round.teamWords[0])}</div><div class="tn">${teams[0].join(", ")}</div></div>
        <div class="team"><div class="tw">${esc(round.teamWords[1])}</div><div class="tn">${teams[1].join(", ")}</div></div>
      </div>`;
  }
  return phase + (phase === "vote" ? JSON.stringify(votes) : "");
}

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
    const st = claimState();
    const myVote = st && st.phase !== "debate" ? st.votes[S.pid] : null;
    const voting = st && st.phase === "vote" && st.voters.includes(S.pid);
    const html = order.map(w => `<div class="word${w === mine ? " mine" : ""}${crossed[w] && !voting ? " crossed" : ""}${w === myVote ? " voted" : ""}" data-w="${esc(w)}">${esc(w)}</div>`).join("");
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
    const pickable = S.picking && p !== S.pid && round && round.assign && p in round.assign;
    const picked = S.picking && S.picking.includes(p);
    return `<li class="${pickable ? "pickable" : ""}${picked ? " picked" : ""}" data-p="${esc(p)}"><span class="dot${on ? "" : " off"}" title="${on ? "connected" : "disconnected"}"></span>${markHTML}<span class="pname${p === S.pid ? " me" : ""}" data-p="${esc(p)}">${esc(pl.name)}${p === S.pid ? " (you)" : ""}</span>${tag}${kick}</li>`;
  }).join("");


  S.claimKey = renderClaim();
}

// tick: re-render when the phase changes, otherwise just update the clock
setInterval(() => {
  if (!S.joined) return;
  const st = claimState();
  const key = st ? st.phase : "none";
  if (key !== S.tickKey) { S.tickKey = key; render(); return; }
  const ck = document.querySelector("#claim .clock");
  if (ck && st) ck.textContent = clock(st.left);
}, 250);


// ---------- clicks ----------
$("board").addEventListener("click", e => {
  const w = e.target.closest(".word")?.dataset.w;
  const round = S.game && S.game.round;
  if (!w || !round) return;
  const st = claimState();
  if (st && st.phase === "vote" && st.voters.includes(S.pid)) {
    set(ref(db, `${ROOT}/${S.room}/votes/${S.pid}`), { w, r: round.n });
    return;
  }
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
  if (S.picking && p && p !== S.pid && round && round.assign && p in round.assign) {
    if (S.picking.includes(p)) S.picking = S.picking.filter(x => x !== p);
    else if (S.picking.length < 2) S.picking.push(p);
    render();
    return;
  }
  if (p && p !== S.pid && round) {
    const m = S.marks[round.n] || (S.marks[round.n] = {});
    m[p] = m[p] === "same" ? "diff" : m[p] === "diff" ? undefined : "same";
    render();
  }
});
