# Harrow Game

Two phones, one arena. One person makes a match and shares the code. The other joins from their own phone. When a round ends, the loser sends a request and the other phone accepts, and both start on the same snakes.

## Why the other phone does not glitch

Only one phone runs the arena. The person who made the match is the host. Their phone moves both snakes, places the food, and decides who died. The other phone never builds its own private world. It only sends steering and paints the pictures the host sends.

That is the bug this avoids. If both phones invented a world and then tried to blend them, the phone that accepted a rematch would slide its snakes out of the old private arena into the shared one. Bodies would stretch, food would jump, and the countdown would sit on the wrong snakes.

Instead, every picture of the arena is stamped with a round number. The first picture of a new round **replaces** what the other phone is showing. It does not blend. The snakes, the trails, and the food appear already in the new places. Later pictures in that same round are eased over about a tenth of a second, only so motion stays smooth while playing. A late picture from the round that just ended is thrown away, so an old packet cannot drag the other phone backward.

## One person dies, the other accepts, it starts

There is no "waiting for it to sync" step.

1. The person who died taps **Send request**. That is only a flag on the shared arena: this seat wants another round. Their phone says it is waiting for the other person to accept. It is waiting for that tap, not for a sync.
2. The other phone shows **Accept**. Tapping it does not start a second local game. The host phone clears the request and begins the next round in the same moment: both snakes are placed, food is laid out, and a three-second countdown starts.
3. That new picture is sent right then, on the reliable channel and as a normal state update. The other phone sees a new round number, drops the old picture, and draws the countdown. Both phones are already on those snakes. Nothing sits on a "syncing" screen in between.

The same replace-don't-blend rule is what makes the first join clean. The guest phone stays blank until the host's first picture arrives, then it snaps onto that arena. It never grows a snake of its own and then tries to catch up.
