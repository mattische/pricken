# Pricken

Sällskapsspel på världskartan. En fråga visas, alla sätter sin markör på en karta utan namn, och den som är närmast får poäng.

**Spela:** https://mattische.github.io/pricken/

## Så spelar man

1. Spelledaren väljer *Starta ett nytt spel*: svårighetsgrad, kategorier, tid per fråga och poäng för vinst.
2. De andra skannar QR-koden, öppnar länken eller skriver spelkoden. Varje mobil är en spelare eller ett par och får en egen färg (högst 8).
3. TV:n: öppna sidan i TV:ns webbläsare (eller en dator på HDMI), skriv koden och välj *Visa på TV*. Spelleder man från en dator finns *Öppna TV-bilden i nytt fönster* vid QR-koden.
   **Speglar du mobilen till TV:n?** Tryck *Spegla mobilen till TV:n* vid QR-koden och vrid mobilen. Då får mobilen TV-utseendet, och svaret är dolt även för dig tills du visar det.
4. Tryck på kartan för att sätta markören. Dra den eller tryck på en ny plats för att flytta den, så länge tiden inte är ute.
5. Tryck *Svara* när du är klar. Då låses markören och laget får en bock hos alla. Trycker man inte på *Svara* räknas markören där den står när tiden går ut. Har alla svarat stoppas tiden direkt.
6. När tiden är ute syns allas markörer. Spelledaren trycker *Visa svar*. Närmast får 1 poäng, och alla skärmar visar hur nära var och en kom och hur poängen står.

Spelledaren kan när som helst trycka *Avsluta*, ändra inställningarna och börja om med samma lag. I lobbyn finns *Ändra inställningar*.

En spelledare som inte spelar själv ser svaret hela tiden, utom när mobilen speglas. En som spelar med ser det samtidigt som alla andra.

Spelledarens mobil håller i spelet, så sidan behöver vara öppen där. Laddas den om fortsätter spelet där det var.

## Lägg till frågor

Frågorna ligger i `questions/`, en fil per kategori och en rad per fråga:

```json
{"niva":2,"under":"Fotboll","fraga":"Var spelades herrarnas VM-final 2010?","svar":"Johannesburg, Sydafrika","plats":"FNB Stadium"}
```

| Fält | Betyder |
|---|---|
| `niva` | 1 lätt, 2 medel, 3 svår |
| `under` | underkategori, visas som *Sport / Fotboll* |
| `fraga`, `svar` | texterna som visas |
| `plats` | artikelnamn på engelska Wikipedia, används för att hämta koordinater |
| `lat`, `lon` | rätt plats |

Kör `npm run koordinater` så fylls `lat` och `lon` i från Wikipedia, eller skriv dem själv (då behövs inte `plats`). Svaret ska vara en punkt, inte ett helt land.

**Fråga med bild:** lägg bilden i `bilder/` (högst 400 kB) och lägg till två fält:

```json
{"niva":1,"under":"Personer","fraga":"Var föddes personen på bilden?","bild":"a1b2c3.webp","foto":"Fotografens namn, CC BY-SA 4.0","svar":"…","plats":"Malmö"}
```

`foto` visas tillsammans med svaret. Använd bara bilder du får publicera, till exempel från [Wikimedia Commons](https://commons.wikimedia.org/), och ge filen ett namn som inte avslöjar svaret. Källor till bilderna som följer med finns i [bilder/KALLOR.md](bilder/KALLOR.md).

**Ny kategori:** skapa `questions/mat.json` med `{"kategori": "Mat", "fragor": [ … ]}` och lägg till `"mat"` i `questions/index.json`. Den dyker upp i spelet av sig själv.

Kategorierna lottas lika ofta även om de har olika många frågor.

Vid push till `main` testas frågorna. Är något fel publiceras inget, och den gamla versionen ligger kvar.

## Teknik

Statiska filer på GitHub Pages, utan byggsteg eller npm-paket. `npm start` kör lokalt, `npm test` testar.

- `js/game.js` regler, `js/net.js` nät, `js/map.js` karta, `js/app.js` skärmar.
- Mobilerna pratar via två öppna MQTT-tjänster (HiveMQ och EMQX) samtidigt, så det räcker att en fungerar. De ger ingen driftgaranti; en egen server byts in överst i `js/net.js`.
- Meddelandena krypteras med en nyckel ur spelkoden. Koden är kort, så det skyddar mot nyfikna, inte mot någon som verkligen försöker.
- Svaret skickas inte till spelarna innan det visas. Frågefilerna är däremot offentliga, så den som letar upp dem kan fuska.

Karta: [Natural Earth](https://www.naturalearthdata.com/) via [world-atlas](https://github.com/topojson/world-atlas). QR-kod: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT). Koordinater: Wikipedia och Wikidata.
