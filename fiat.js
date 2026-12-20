/*
 * Fiat modul — jezgra bez DOM-a.
 * Sučelje prema pružatelju (provider) je isto za sandbox i za pravog pružatelja
 * (banka / Open Banking / EMI). Ovdje je implementiran SANDBOX: knjiga se vodi lokalno,
 * tečajevi su pravi (ECB preko Frankfurter API-ja, kripto preko CoinGecka).
 */
(function (root) {
  'use strict';

  const FIAT_DEFAULTS = {
    fxApi: 'https://api.frankfurter.dev/v1',
    cryptoApi: 'https://api.coingecko.com/api/v3',
    feeBps: 50,          // naknada za konverziju: 0,50 %
    quoteSeconds: 30     // koliko dugo vrijedi ponuda tečaja
  };
  // Valute koje objavljuje ECB (decimalna mjesta)
  const CURRENCIES = {
    EUR: 2, USD: 2, PLN: 2, GBP: 2, CHF: 2, CZK: 2, HUF: 2, SEK: 2, NOK: 2, DKK: 2, RON: 2, CAD: 2, AUD: 2, JPY: 0
  };
  const CURRENCY_NAMES = {
    EUR: 'Euro', USD: 'Američki dolar', PLN: 'Poljski zlot', GBP: 'Britanska funta', CHF: 'Švicarski franak',
    CZK: 'Češka kruna', HUF: 'Mađarska forinta', SEK: 'Švedska kruna', NOK: 'Norveška kruna', DKK: 'Danska kruna',
    RON: 'Rumunjski lej', CAD: 'Kanadski dolar', AUD: 'Australski dolar', JPY: 'Japanski jen'
  };
  const CRYPTO = { BTC: 'bitcoin', ETH: 'ethereum', USDC: 'usd-coin', USDT: 'tether' };
  const decimals = (c) => (c in CURRENCIES ? CURRENCIES[c] : 2);

  // ---------- Iznosi (u najmanjim jedinicama, cijeli brojevi) ----------
  function toMinor(str, currency) {
    const d = decimals(currency);
    str = String(str).trim().replace(/\s/g, '').replace(',', '.');
    const re = d ? new RegExp('^\\d+(\\.\\d{1,' + d + '})?$|^\\.\\d{1,' + d + '}$') : /^\d+$/;
    if (!re.test(str)) throw new Error(d ? `Neispravan iznos (najviše ${d} decimale)` : 'Neispravan iznos (bez decimala)');
    const [i, f = ''] = str.split('.');
    const v = Number(i || '0') * 10 ** d + Number((f + '00').slice(0, d) || 0);
    if (!Number.isSafeInteger(v)) throw new Error('Iznos je prevelik');
    return v;
  }
  const fromMinor = (v, currency) => v / 10 ** decimals(currency);
  function format(v, currency, locale) {
    return new Intl.NumberFormat(locale || 'hr-HR', { style: 'currency', currency, minimumFractionDigits: decimals(currency), maximumFractionDigits: decimals(currency) }).format(fromMinor(v, currency));
  }

  // ---------- IBAN ----------
  const IBAN_LEN = { HR: 21, BA: 20, RS: 22, SI: 19, ME: 22, MK: 19, PL: 28, DE: 22, AT: 20, IT: 27, FR: 27, ES: 24, NL: 18, BE: 16, CH: 21, GB: 22, IE: 22, CZ: 24, SK: 24, HU: 28, RO: 24, BG: 22, SE: 24, NO: 15, DK: 18, FI: 18, LU: 20, PT: 25, GR: 27, LT: 20, LV: 21, EE: 20 };
  const cleanIban = (s) => String(s || '').replace(/[\s-]/g, '').toUpperCase();
  function validateIban(s) {
    const iban = cleanIban(s);
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
    const len = IBAN_LEN[iban.slice(0, 2)];
    if (len && iban.length !== len) return false;
    const re = iban.slice(4) + iban.slice(0, 4);
    let rem = 0;
    for (const ch of re) {
      const n = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
      for (const digit of n) rem = (rem * 10 + Number(digit)) % 97;
    }
    return rem === 1;
  }
  const formatIban = (s) => cleanIban(s).replace(/(.{4})/g, '$1 ').trim();

  // ---------- Tečajevi ----------
  async function getJson(url) {
    const r = await fetch(url, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('Tečajna lista nije dostupna (HTTP ' + r.status + ')');
    return r.json();
  }
  /** Vraća { base:'EUR', date, rates:{EUR:1, USD:1.08, ...}, fetched } — broj jedinica valute za 1 EUR. */
  async function fetchFxRates(cfg) {
    const d = await getJson(`${cfg.fxApi}/latest?base=EUR&symbols=${Object.keys(CURRENCIES).filter((c) => c !== 'EUR').join(',')}`);
    if (!d || !d.rates) throw new Error('Neočekivan odgovor tečajne liste');
    const rates = { EUR: 1 };
    for (const [k, v] of Object.entries(d.rates)) if (k in CURRENCIES && Number(v) > 0) rates[k] = Number(v);
    return { base: 'EUR', date: d.date || null, rates, fetched: Date.now() };
  }
  /** Vraća { BTC:{EUR:..,USD:..}, ETH:{..}, USDC:{..}, fetched } */
  async function fetchCryptoPrices(cfg, fiatList) {
    const vs = fiatList.map((c) => c.toLowerCase()).join(',');
    const d = await getJson(`${cfg.cryptoApi}/simple/price?ids=${Object.values(CRYPTO).join(',')}&vs_currencies=${vs}`);
    const out = { fetched: Date.now() };
    for (const [sym, id] of Object.entries(CRYPTO)) {
      out[sym] = {};
      for (const c of fiatList) { const v = d[id] && d[id][c.toLowerCase()]; if (Number(v) > 0) out[sym][c] = Number(v); }
    }
    return out;
  }
  /** Tečaj from→to (koliko "to" za 1 "from"), fiat ili kripto. Vraća null ako nema podataka. */
  function crossRate(fx, crypto, from, to) {
    if (from === to) return 1;
    const inEur = (c) => {
      if (fx && fx.rates[c]) return 1 / fx.rates[c];              // vrijednost 1 jedinice u EUR
      if (crypto && crypto[c] && crypto[c].EUR) return crypto[c].EUR;
      return null;
    };
    const a = inEur(from), b = inEur(to);
    return a && b ? a / b : null;
  }
  const isFiat = (c) => c in CURRENCIES;

  /** Ponuda za konverziju fiat→fiat (izvršiva) ili s kriptom (samo informativno). */
  function quote({ fx, crypto, from, to, amountMinor, feeBps, quoteSeconds }) {
    const rate = crossRate(fx, crypto, from, to);
    if (!rate) throw new Error('Nema tečaja za ' + from + '/' + to);
    const executable = isFiat(from) && isFiat(to);
    const fee = executable ? Math.ceil(amountMinor * feeBps / 10000) : 0;
    const net = amountMinor - fee;
    const receive = executable
      ? Math.floor(fromMinor(net, from) * rate * 10 ** decimals(to) + 1e-9)
      : fromMinor(net, from) * rate; // za kripto: decimalni broj
    return { from, to, amountMinor, fee, rate, receive, executable, expires: Date.now() + quoteSeconds * 1000, rateDate: fx && fx.date };
  }

  // ---------- Sandbox pružatelj ----------
  /**
   * Pružatelj mora imati iste metode i za pravu integraciju:
   *   accounts(), transactions(), pay(), convert(), (sandbox: deposit(), openAccount())
   * store: { get(key, default), set(key, value) }
   */
  function SandboxProvider(store) {
    const KEY = 'fiat';
    const load = () => store.get(KEY, null) || { accounts: [{ currency: 'EUR', balance: 0 }, { currency: 'USD', balance: 0 }, { currency: 'PLN', balance: 0 }], txs: [], recipients: [] };
    const save = (s) => store.set(KEY, s);
    const id = () => 'tx_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    function account(s, cur) {
      const a = s.accounts.find((x) => x.currency === cur);
      if (!a) throw new Error('Nemaš račun u valuti ' + cur);
      return a;
    }
    return {
      name: 'Sandbox',
      isSandbox: true,
      async accounts() { return load().accounts.map((a) => ({ ...a })); },
      async transactions() { return load().txs.slice(); },
      async recipients() { return load().recipients.slice(); },
      async openAccount(cur) {
        if (!isFiat(cur)) throw new Error('Nepodržana valuta');
        const s = load();
        if (s.accounts.some((a) => a.currency === cur)) throw new Error('Račun u ' + cur + ' već postoji');
        s.accounts.push({ currency: cur, balance: 0 }); save(s);
      },
      async deposit(cur, minor) {
        if (!(minor > 0)) throw new Error('Iznos mora biti veći od nule');
        const s = load(); account(s, cur).balance += minor;
        const tx = { id: id(), type: 'deposit', time: Date.now(), currency: cur, amount: minor, title: 'Testna uplata (sandbox)' };
        s.txs.unshift(tx); save(s); return tx;
      },
      async pay({ currency, amountMinor, name, iban, reference, saveRecipient }) {
        name = String(name || '').trim();
        if (name.length < 2) throw new Error('Upiši ime primatelja');
        if (!validateIban(iban)) throw new Error('IBAN nije ispravan');
        if (!(amountMinor > 0)) throw new Error('Iznos mora biti veći od nule');
        const s = load(); const a = account(s, currency);
        if (a.balance < amountMinor) throw new Error('Nedovoljno sredstava na računu ' + currency);
        a.balance -= amountMinor;
        const tx = { id: id(), type: 'payment', time: Date.now(), currency, amount: -amountMinor, title: name, iban: cleanIban(iban), reference: String(reference || '').slice(0, 140), status: 'Izvršeno (sandbox)' };
        s.txs.unshift(tx);
        if (saveRecipient && !s.recipients.some((r) => r.iban === cleanIban(iban))) s.recipients.push({ name, iban: cleanIban(iban) });
        save(s); return tx;
      },
      async removeRecipient(iban) { const s = load(); s.recipients = s.recipients.filter((r) => r.iban !== iban); save(s); },
      async convert(q) {
        if (!q.executable) throw new Error('Ova konverzija nije izvršiva u sandboxu');
        if (Date.now() > q.expires) throw new Error('Ponuda je istekla — osvježi tečaj');
        const s = load(); const a = account(s, q.from);
        let b = s.accounts.find((x) => x.currency === q.to);
        if (!b) { b = { currency: q.to, balance: 0 }; s.accounts.push(b); }
        if (a.balance < q.amountMinor) throw new Error('Nedovoljno sredstava na računu ' + q.from);
        a.balance -= q.amountMinor; b.balance += q.receive;
        const tx = { id: id(), type: 'fx', time: Date.now(), currency: q.from, amount: -q.amountMinor, to: q.to, received: q.receive, fee: q.fee, rate: q.rate, title: `Konverzija ${q.from} → ${q.to}` };
        s.txs.unshift(tx); save(s); return tx;
      },
      async wipe() { store.set(KEY, null); }
    };
  }

  const Fiat = { FIAT_DEFAULTS, CURRENCIES, CURRENCY_NAMES, CRYPTO, decimals, toMinor, fromMinor, format, validateIban, cleanIban, formatIban, fetchFxRates, fetchCryptoPrices, crossRate, quote, isFiat, SandboxProvider };
  root.Fiat = Fiat;
  if (typeof module !== 'undefined' && module.exports) module.exports = Fiat;
})(typeof window !== 'undefined' ? window : globalThis);
