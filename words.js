// Word lists. Each list is a plain array of single words.
const everyday = `
apple anchor angel ant arrow attic avocado axe baby backpack bacon badge bagel ball balloon banana bandage bank
barn basket bat bath beach beard bear bed bee bell belt bench bicycle bird blanket blender boat bone book boot
bottle bowl box bracelet brain bread brick bridge broom bubble bucket bug bus butter butterfly button cabin cactus
cake camel camera camp candle candy cannon canoe cap car card carpet carrot castle cat cave chain chair chalk cheese
cherry chess chicken chimney chocolate church circus clock cloud clown coat coconut coffee coin comb comet compass
cookie corn couch cow crab crayon crown cup cupcake curtain dart desert desk diamond dice dinosaur doctor dog doll
dolphin donkey door dragon drawer dress drum duck eagle earring egg elephant elevator engine envelope eraser eye
fan farm feather fence fire fish flag flashlight flower flute fog football forest fork fountain fox frog garden
garlic ghost giant gift giraffe glass glove glue goat gold goose grape grass guitar hammer hammock harbor harp hat
helmet hive honey hook horse hose hospital hotel igloo iron island jacket jam jar jeans jelly jungle kangaroo kettle
key king kite kitchen knife ladder lake lamp lantern laptop lemon letter library lighthouse lion lizard lobster lock
magnet map marble mask match medal mermaid microphone milk mirror monkey moon mop moose motorcycle mountain mouse
mud mushroom museum nail necklace nest net newspaper noodle nose notebook nut oar ocean octopus onion orange owl
paint pajamas pancake panda paper parachute parrot party peach peanut pear pearl pen pencil penguin pepper piano
pickle pie pig pillow pilot pineapple pirate pizza planet plate pocket pond popcorn potato pumpkin puppet puzzle
pyramid queen rabbit raccoon radio rain rainbow rake robot rocket roof rope rose ruler sailboat salad sandwich
saw scarf school scissors seal shark sheep shell ship shoe shovel skateboard skeleton ski skunk sled snail snake
snow soap sock sofa soup spider spoon squirrel stadium stamp star statue stove submarine sugar suitcase sun sword
table taco tank teapot telescope tent tiger toast toilet tomato tooth toothbrush tornado tower tractor train tree
trophy truck trumpet tunnel turtle umbrella unicorn vacuum vase violin volcano wagon wallet walrus watch waterfall
whale wheel whistle window wizard wolf worm yacht yogurt zebra zipper
`;

const tricky = `
alibi ambush anthem archive auction avalanche ballot banquet bargain beacon blueprint bonfire boomerang bouquet
boycott bribe brochure buffet bunker cabinet campaign canyon caravan carnival cartoon casino census ceremony
champion chaos charity chorus cipher citadel clinic coalition cocktail colony comedy compass concert contract
corridor costume courtroom crater crusade curfew cyclone debate decoy deposit detective diploma disguise dungeon
dynasty eclipse embassy empire encore epidemic escape estate exile expedition fable factory famine festival fiction
finale fortress fossil fraud frontier funeral galaxy gallery garage gossip graffiti gravity guardian harvest heist
heritage hostage hurricane illusion inferno inheritance insomnia interview invasion jackpot journal jury karaoke
labyrinth landslide laundry legend lottery lullaby marathon market martyr massage meadow mirage miracle monastery
monopoly monsoon monument mutiny mystery myth nightmare nomad oasis olympics opera oracle orbit orchestra outlaw
pageant palace pandemic parade paradox passport patent pharmacy pilgrim plague podcast portrait prairie prophecy
protest quarantine quarry quest raffle ransom rebellion recipe referee refugee rehearsal relic reunion revolution
riddle ritual rodeo romance ruins rumor safari sanctuary satellite scandal scholar sculpture seance sermon shipwreck
siege slogan souvenir spa spotlight stampede strike summit superstition surgery swamp symphony tavern telegram
theater thunder tournament tragedy treason treasure trench tribe tribute tsunami tycoon utopia vaccine vault verdict
villain vineyard voyage warranty wedding wilderness witness workshop zoo
`;

const food = `
anchovy apricot artichoke asparagus bagel baguette barbecue biscuit blueberry bratwurst brownie burrito butter
cabbage caramel cashew casserole caviar celery cereal cheddar cheesecake chili chowder cinnamon clam cobbler
coleslaw cookie crepe croissant crouton cucumber cupcake curry custard date donut dumpling eclair eggplant enchilada
falafel fig fondue fudge garlic gelato ginger granola gravy guacamole gumbo hamburger hazelnut honey hummus jalapeno
jerky kale ketchup kiwi lasagna lemonade lentil licorice lime lobster macaroni mango maple marshmallow mayonnaise
meatball melon meringue milkshake mint muffin mustard nacho nectarine noodle nutmeg oatmeal olive omelet oyster
paella pancake papaya pasta peanut pecan pepperoni pesto pickle pistachio pizza plum popcorn pork pretzel pudding
quiche radish raisin ramen raspberry ravioli risotto salami salmon salsa sausage scone shrimp smoothie sorbet souffle
spaghetti spinach sprinkles squash steak stew strawberry sushi syrup taco tangerine tea toffee tofu tortilla truffle
tuna turkey turnip vanilla waffle walnut wasabi watermelon yam
`;

function parse(s) {
  return [...new Set(s.split(/\s+/).map(w => w.trim()).filter(Boolean))];
}

export const WORD_LISTS = {
  everyday: { label: "Everyday things", words: parse(everyday) },
  tricky: { label: "Tricky (events & places)", words: parse(tricky) },
  food: { label: "Food", words: parse(food) },
};
