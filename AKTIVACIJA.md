# Aktivacija: od ove mape do žive aplikacije

Model: **nekustodijalni novčanik (PWA)**. Ključevi su samo na uređajima korisnika, a kupnju i prodaju kripta radi licencirani partner (Ramp). Nemaš poslužitelj s korisničkim sredstvima.

Redoslijed je bitan: ništa od koraka 6 nadalje nemoj raditi prije koraka 1–5.

---

## Korak 1 — Pravno mišljenje (1–3 tjedna)

Prije objave pitaj fintech odvjetnika u zemlji gdje registriraš tvrtku:
- Je li čisto nekustodijalni softverski novčanik izvan MiCA licence u tvojoj situaciji (obično jest, ali ovisi o modelu prihoda i o tome što nudiš).
- Treba li ugovor s Rampom posebnu registraciju (npr. ako primaš proviziju).
- Neka pregleda i popuni `privatnost.html` i `uvjeti.html` (sad su NACRTI s praznim poljima).

## Korak 2 — Tvrtka, domena, e-pošta (1 tjedan)

- Pravna osoba (d.o.o., j.d.o.o. ili sp. z o.o.). Treba ti za ugovor s Rampom i za pravne stranice.
- Domena, npr. `novcanik.hr`. Kupi je kod registrara koji podržava zaključavanje domene i 2FA.
- Adresa za podršku, npr. `podrska@novcanik.hr`. Upiši je u `config.js → legal.supportEmail`.

## Korak 3 — Ugovor s on-ramp partnerom (2–6 tjedana)

1. Prijavi se na https://rampnetwork.com (za partnere). Ramp provodi provjeru tvoje tvrtke (KYB).
2. Dobit ćeš **hostApiKey** (javni ključ). Upiši ga u `config.js → ramp.hostApiKey`.
3. Dodaj URL logotipa (`ramp.hostLogoUrl`), npr. `https://novcanik.hr/icon-512.png`.
4. Provjeri s Rampom da njihovo testno okruženje (`app.dev.ramp-network.org`) radi s tvojim ključem i koje kodove imovine podržava (aplikacija koristi `BTC_BTC`, `ETH_ETH`, `ETH_USDC`, `ETH_USDT`).

Dok ključa nema, aplikacija radi normalno, a gumb "Kupi/prodaj" je isključen s porukom.

## Korak 4 — Sigurnosna revizija koda (2–4 tjedna) — OBAVEZNO prije pravog novca

- Neovisna revizija `core.js` (ključevi, šifriranje, potpis transakcija), `app.js` i `fiat-ui.js`. Traži tvrtku s iskustvom u novčanicima (npr. Trail of Bits, Cure53, Least Authority ili lokalni specijalisti).
- Ispravi nalaze i objavi sažetak revizije na stranici, jer to gradi povjerenje korisnika.
- Pokreni bug bounty (npr. Immunefi ili vlastiti `security.txt` s adresom za prijave).

## Korak 5 — Interno testiranje na testnetu (1–2 tjedna)

- Objavi na testnoj adresi (korak 6) s `defaultNetwork: 'testnet'`.
- 5–20 testera: kreiranje, uvoz fraze, primanje i slanje na svim mrežama, zaključavanje, brisanje, rad na iPhoneu (Safari) i Androidu (Chrome).
- Provjeri kompatibilnost: uvezi istu frazu u drugi novčanik (npr. Sparrow za BTC, MetaMask za ETH). Adrese moraju biti iste.

## Korak 6 — Objava (1 dan)

**Preporuka: Cloudflare Pages** (besplatno, globalni CDN, DDoS zaštita, automatski čita `_headers`).

1. Napravi **privatni** GitHub repozitorij i učitaj ovu mapu. Uključi 2FA na GitHubu.
2. Cloudflare → Workers & Pages → Create → Pages → Connect to Git → odaberi repozitorij.
   Build command: *(prazno)*, Output directory: `/`.
3. Custom domains → dodaj `novcanik.hr` (i `www`). HTTPS se uključuje sam.
4. Provjeri sigurnosna zaglavlja na https://securityheaders.com (cilj: A ili A+).
5. Uključi **zaštitu grane** na GitHubu (svaka promjena ide kroz pregled), jer tko može mijenjati kod, može ukrasti sredstva korisnika.

Alternativa: Netlify (isto čita `_headers`). Ne koristi hosting bez HTTPS-a.

## Korak 7 — Prijelaz na pravi novac

1. U `config.js` postavi `defaultNetwork: 'mainnet'` (korisnici i dalje mogu birati testnet).
2. Ti prvi: pošalji male iznose BTC, ETH, USDC i USDT tamo i natrag, te kupi malo preko Rampa.
3. Tek onda javno lansiraj.

## Korak 8 — Održavanje

- **Svaka nova verzija**: promijeni broj u `sw.js` (`novcanik-v3` → `v4`) da korisnici dobiju novu verziju.
- **Mrežni servisi**: zadano su besplatni javni (mempool.space, publicnode.com, CoinGecko). Kad porastu korisnici, prijeđi na plaćene s ugovorom o dostupnosti (npr. Alchemy/Infura za Ethereum, vlastiti mempool/Electrs čvor za BTC, CoinGecko Pro). Mijenjaju se u `core.js → NETWORKS`.
- **Nadzor**: postavi uptime monitoring za domenu (npr. UptimeRobot) i praćenje grešaka (npr. Sentry, ali bez slanja adresa ili iznosa).
- **Ovisnosti**: biblioteke u `lib/` ažuriraj samo nakon provjere (ethers, qrcode-generator).

---

## Okvirni troškovi (faza 1)

| Stavka | Okvirno |
|---|---|
| Pravni savjet + pravne stranice | 1.000–4.000 € |
| Sigurnosna revizija koda | 5.000–25.000 € |
| Domena, hosting (Cloudflare Pages) | ~20 €/god. |
| Ramp partnerstvo | obično bez naknade za integraciju; Ramp naplaćuje korisnicima |
| Plaćeni RPC/API kad porastu korisnici | 0–300 €/mj. |

Iznosi su gruba orijentacija i ovise o pružatelju i opsegu, pa traži ponude.

## Što aplikacija sada ima

- Nekustodijalni novčanik: Bitcoin (BIP84, bc1…), Ethereum, USDC, USDT, vlastiti ERC-20 tokeni
- Prekidač **testnet / mainnet** s potvrdom rizika; mreže se strogo odvajaju (mainnet odbija testnet adrese i obrnuto)
- Na mainnetu: vrijednost u EUR prije slanja, obavezna potvrda kvačicom, upozorenje pri prvom slanju na novu adresu
- Fiat: na mainnetu kupnja/prodaja preko Rampa i kalkulator tečaja; na testnetu sandbox računi, plaćanja i konverzije za probu
- PWA: instalacija na mobitel, rad bez mreže za samu aplikaciju, sigurnosna zaglavlja
- Nacrti pravila privatnosti i uvjeta korištenja

## Sljedeća poboljšanja (preporuka)

- Otključavanje biometrijom (WebAuthn passkey) umjesto samo lozinke
- Skeniranje QR koda kamerom
- Nova BTC adresa za svaki primitak (bolja privatnost)
- Nativne aplikacije za App Store i Google Play (Capacitor) kad PWA dokaže tržište
