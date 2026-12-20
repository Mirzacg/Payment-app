# Novčanik — nekustodijalni kripto novčanik (PWA)

**Za objavu pročitaj `AKTIVACIJA.md`.**

Novčanik za čuvanje i plaćanje: **Bitcoin**, **Ethereum**, **USDC** i **USDT** (plus vlastiti ERC-20 tokeni), s prekidačem **mainnet / testnet** (Bitcoin testnet4, Ethereum Sepolia).
Radi u pregledniku na računalu, a na mobitelu se instalira kao aplikacija (PWA).

> ⚠️ Prije korištenja s pravim novcem obavezna je neovisna sigurnosna revizija (vidi AKTIVACIJA.md, korak 4). Zadana mreža u `config.js` je testnet.

## Što aplikacija radi

- **Novi novčanik**: 12 riječi (BIP39), provjera da si ih zapisao/la, lozinka
- **Uvoz** postojeće fraze (12–24 riječi)
- **Stanja**: tBTC (potvrđeno + na čekanju), SepoliaETH, USDC, dodani tokeni
- **Slanje plaćanja**: pregled prije slanja (iznos, naknada, ukupno), izbor brzine za BTC, gumb MAX
- **Primanje**: adresa + QR kod; **zahtjev za plaćanje** s iznosom (BIP21 `bitcoin:` i EIP-681 `ethereum:` URI)
- **Povijest**: BTC iz mempool.space, ETH/tokeni (poslano iz aplikacije + link na Etherscan)
- **Sigurnost**: fraza šifrirana (PBKDF2-SHA256 310 000 iteracija + AES-256-GCM) i spremljena samo na uređaju, automatsko zaključavanje, prikaz fraze uz lozinku, brisanje s uređaja

## Fiat modul (sandbox)

Kartica **Fiat** u donjem izborniku ima tri dijela:

- **Uvid**: računi u EUR, USD i PLN (mogu se otvoriti i GBP, CHF, CZK, HUF, SEK, NOK, DKK, RON, CAD, AUD, JPY), ukupno stanje u odabranoj valuti po ECB tečaju, popis transakcija s filtrom (plaćanja / konverzije / uplate). Gumb *Testna uplata* simulira dolazni novac.
- **Plaćanje**: SEPA-stil prijenos na IBAN. Provjera IBAN-a (mod-97 i duljina po državi), opis / poziv na broj, spremljeni primatelji, pregled prije potvrde.
- **Konverzija**: fiat↔fiat po pravom ECB tečaju (Frankfurter API) s naknadom (zadano 0,5 %, mijenja se u Postavkama). Ponuda vrijedi 30 sekundi, zatim se tečaj sam osvježi. Kripto parovi (BTC, ETH, USDC ↔ valute) rade kao kalkulator tržišne vrijednosti (CoinGecko). Ne izvršavaju se, jer kupnja i prodaja kripta za fiat zahtijeva licenciranog pružatelja.

Iznosi se čuvaju u najmanjim jedinicama (centima), bez grešaka zaokruživanja. Knjiga se vodi lokalno na uređaju i briše se zajedno s novčanikom.

### Prelazak na pravi novac

`fiat.js` definira sučelje pružatelja (`accounts`, `transactions`, `recipients`, `pay`, `convert`). `SandboxProvider` je jedna implementacija. Za pravi novac napiši drugu s istim metodama koja zove backend, a backend zove licenciranog pružatelja. Primjeri: Open Banking / PSD2 agregator za uvid i plaćanja, EMI ili banka s API-jem (npr. Wise Platform, Revolut Business API) za račune i konverzije, on/off-ramp (npr. MoonPay, Transak, Ramp) za kripto↔fiat. U `fiat-ui.js` zamijeni samo jedan redak: `const provider = …`. API ključevi pružatelja nikad ne idu u preglednik, nego samo na backend.

## Pokretanje

Treba ga poslužiti preko `http://localhost` ili `https://` (preglednik inače ne daje kriptografske funkcije i instalaciju).

**Na računalu**
```bash
cd kripto-novcanik
python3 -m http.server 8080
# otvori http://localhost:8080
```

**Na mobitelu (iOS i Android)**: postavi mapu na bilo koji besplatni statički hosting s HTTPS-om, npr.:
- **Netlify Drop**: povuci mapu na https://app.netlify.com/drop
- **GitHub Pages**: novi repozitorij → učitaj datoteke → Settings → Pages
- **Cloudflare Pages**

Zatim otvori adresu na mobitelu i odaberi **Dodaj na početni zaslon** (Safari: Dijeli → Dodaj na početni zaslon; Chrome: ⋮ → Instaliraj aplikaciju).

## Testni novčići (faucet)

- tBTC (testnet4): https://mempool.space/testnet4/faucet
- SepoliaETH: https://cloud.google.com/application/web3/faucet/ethereum/sepolia
- USDC na Sepoliji: https://faucet.circle.com/ (za slanje tokena treba i malo SepoliaETH za naknadu)

## Tehnički detalji

| | Bitcoin | Ethereum / tokeni |
|---|---|---|
| Mreža | testnet4 | Sepolia (chainId 11155111) |
| Putanja | `m/84'/1'/0'/0/0` (P2WPKH, `tb1q…`) | `m/44'/60'/0'/0/0` |
| Podaci | mempool.space Esplora API | publicnode.com RPC |
| Slanje na | `tb1q`, `tb1p` (taproot), `m`/`n`, `2…` | bilo koja `0x` adresa |

- USDC ugovor (Circle, Sepolia): `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`
- API i RPC adrese mogu se promijeniti u Postavkama.
- Biblioteke su spremljene lokalno u `lib/` (ethers 6.13.4, qrcode-generator 1.4.4), bez učitavanja koda s tuđih servera.
- BTC transakcije gradi i potpisuje `core.js` (BIP143, RBF uključen). Testirano protiv `bitcoinjs-lib`: adrese, skripte, potpisi i cijele transakcije su bajt-po-bajt identični.

## Datoteke

```
index.html            sučelje
app.js                logika sučelja
config.js             postavke operatera: zadana mreža, Ramp ključ, pravne poveznice
core.js               ključevi, šifriranje, BTC/ETH transakcije (bez DOM-a)
fiat.js               fiat jezgra: IBAN, tečajevi, konverzije, sandbox pružatelj
fiat-ui.js            fiat sučelje: uvid, plaćanja, konverzije
lib/                  ethers, qrcode
manifest.webmanifest  PWA
sw.js                 rad bez mreže (samo datoteke aplikacije)
icon*.png, icon.svg   ikone
_headers              sigurnosna zaglavlja (Cloudflare Pages / Netlify)
privatnost.html       nacrt pravila privatnosti
uvjeti.html           nacrt uvjeta korištenja
AKTIVACIJA.md         koraci do objave
```

## Ograničenja i sljedeći koraci

- BTC koristi jednu adresu (i za ostatak/kusur) — jednostavno, ali manje privatno. Za produkciju: nova adresa za svaki primitak (gap limit).
- Primljene ETH/token transakcije vide se na Etherscanu, ne u aplikaciji (za to treba indekser ili Etherscan API ključ).
- Nema skeniranja QR koda kamerom (može se dodati npr. bibliotekom `jsQR`).
- Za pravu mrežu (mainnet) potrebni su: neovisna sigurnosna revizija, hardverski novčanik ili sigurno spremište ključeva na mobitelu (npr. Capacitor + Keychain/Keystore), i usklađenost s propisima ako aplikacija drži tuđa sredstva.
