# Prism Table

A colorful, original-art multiplayer matching-card game for 2–8 players.

## Start on Windows

1. Install Node.js 18 or newer if it is not already installed.
2. Double-click `start.cmd`.
3. Open [http://localhost:3000](http://localhost:3000) in your browser.
4. Enter a nickname and create a room. Friends open the same server address and enter the room code.
5. The host starts the game when everyone has joined.

Keep the launcher window open while playing. You can also start the game with `node server.js` from this folder.

## Playing together

On the same Wi-Fi, friends can open `http://YOUR-COMPUTER-IP:3000` using the local network address of the computer running the game. The address must be reachable from their devices. If Windows asks about network access, allow it on your private network if you trust that network.

For friends on different networks, deploy this folder to a Node.js hosting service. Set the start command to `node server.js` and use the public HTTPS address the service provides. Everyone must open that same address. Room codes alone do not connect separate servers.

The server uses the hosting provider's `PORT` setting when available and otherwise uses port 3000. Rooms live in memory and disappear when the server restarts or after three hours of inactivity. Use one server instance so everyone shares the same rooms.

## Rules

Match the discard card by color or symbol. Each player starts with seven cards. Skip and Draw 2 skip the next turn, with Draw 2 also adding two cards. Reverse changes direction and acts as Skip with two players. Wild chooses a color. Wild 4 also makes the next player draw four and skip, and is playable only when you have no card of the current color. Drawing ends your turn. The first player to empty their hand wins.

The host can start another round after a win. Refreshing a tab restores its seat while the server is running.
