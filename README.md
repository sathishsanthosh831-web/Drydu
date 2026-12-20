# Ooru Arena

Live camera AR laser-tag. Friend body ah camera la detect panni head / body / kai / kaal ku damage.

## Files
- `server.js`  rooms, damage (server authoritative), GPS zone, win check
- `index.html` game client (camera, MediaPipe pose, HUD, lobby)
- `render.yaml` Render deploy config

## Local run
```
npm install
npm start
```
Camera ku HTTPS venum. localhost la work aagum. Phone la test panna Render deploy pannu.

## Render deploy
1. Idha oru GitHub repo la push pannu
2. Render > New > Web Service > repo select (render.yaml auto detect aagum)
3. Deploy aanadhum `https://<name>.onrender.com` open pannu

Free plan 15 min idle aana sleep aagum. Game ku Starter plan better.

## How to play
1. Ellaarum phone la site open pannu, host room create pannanum, friends code vechu join
2. Ovvoruthar ku oru color kudukkum. Andha color shirt / band mela pottukko (identify ku)
3. Host oru idathula nindru "Inga irundhu zone set" press pannu (radius meter la)
4. Host Start. 4 sec countdown apram shooting
5. Crosshair friend mela vechu FIRE

## Damage
Final = gun damage x part multiplier. Head 2.5x, body 1x, arm/leg 0.6x.
Pistol 18, Rifle 12, Shotgun 40 (close range falloff), Sniper 60.
Zone ku veliya 10 sec mela irundha 3 HP/sec.

## Known limits (v0.1)
- Ammo/reload client side (friends game ku podhum)
- Color identify light ah poruthu maarum; 2 peru mattum irundha automatic
- Reconnect illa, page refresh pannina room la irundhu poiduvaan
