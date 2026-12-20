/* Fiat modul — sučelje: uvid, plaćanja, konverzije. */
{
  const F = window.Fiat, A = window.App;
  const { store, esc, toast, busy, errMsg } = A;
  const $ = (id) => document.getElementById(id);

  // Pružatelj: ovdje se sandbox zamjenjuje pravom integracijom (isto sučelje metoda).
  const provider = F.SandboxProvider(store);

  let cfg = { ...F.FIAT_DEFAULTS, ...store.get('fiatcfg', {}) };
  let fx = store.get('fxcache', null);         // zadnji poznati tečajevi (za prikaz bez mreže)
  let crypto = store.get('cgcache', null);
  let tab = 'overview', txFilter = 'all', payPending = null, fxQuote = null, fxTimer = null;
  const ALL_FIAT = Object.keys(F.CURRENCIES);
  const CRYPTO_SYMS = Object.keys(F.CRYPTO);
  const fmt = (v, c) => F.format(v, c);
  const opt = (v, label, sel) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(label)}</option>`;

  // ---------- Tečajevi ----------
  async function loadRates(force) {
    const fresh = (x) => x && Date.now() - x.fetched < 60000;
    const jobs = [];
    if (force || !fresh(fx)) jobs.push(F.fetchFxRates(cfg).then((r) => { fx = r; store.set('fxcache', r); }));
    if (force || !fresh(crypto)) jobs.push(F.fetchCryptoPrices(cfg, ['EUR', 'USD', 'PLN']).then((r) => { crypto = r; store.set('cgcache', r); }));
    const res = await Promise.allSettled(jobs);
    const bad = res.find((r) => r.status === 'rejected');
    return bad ? errMsg(bad.reason) : null;
  }
  const rateAge = () => fx ? `ECB tečaj od ${fx.date ? new Date(fx.date + 'T12:00:00').toLocaleDateString('hr-HR') : '—'} · dohvaćeno ${new Date(fx.fetched).toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit' })}` : 'Tečajevi još nisu dohvaćeni';

  // ---------- Navigacija unutar modula ----------
  // Na mainnetu nema sandbox računa: samo kupnja/prodaja preko partnera i kalkulator tečaja.
  const isMain = () => A.network() === 'mainnet';
  const tabsFor = () => (isMain() ? ['ramp', 'fx'] : ['ramp', 'overview', 'pay', 'fx']);
  function setTab(t) {
    if (!tabsFor().includes(t)) t = isMain() ? 'ramp' : 'overview';
    tab = t;
    [...$('fiatTabs').children].forEach((b) => { b.classList.toggle('on', b.dataset.ft === t); b.classList.toggle('hide', !tabsFor().includes(b.dataset.ft)); if (b.dataset.ft === 'fx') b.textContent = isMain() ? 'Kalkulator' : 'Konverzija'; });
    $('fiatBadge').textContent = isMain() ? 'PARTNER' : 'SANDBOX';
    ['ramp', 'overview', 'pay', 'fx'].forEach((x) => $('ft-' + x).classList.toggle('hide', x !== t));
    clearInterval(fxTimer);
    render();
  }
  $('fiatTabs').onclick = (e) => { const b = e.target.closest('button'); if (b) setTab(b.dataset.ft); };

  async function render() {
    if (tab === 'ramp') renderRamp();
    if (tab === 'overview') await renderOverview();
    if (tab === 'pay') await renderPay();
    if (tab === 'fx') await renderFx();
  }

  // ---------- Kupnja / prodaja preko partnera (Ramp, hosted mode) ----------
  let rampFlow = 'ONRAMP', rampAsset = 'BTC';
  const RAMP_CODES = { BTC: 'BTC_BTC', ETH: 'ETH_ETH', USDC: 'ETH_USDC', USDT: 'ETH_USDT' };
  function renderRamp() {
    const R = (window.APP_CONFIG || {}).ramp || {};
    const avail = ['BTC', 'ETH', ...A.tokens().map((t) => t.symbol).filter((s) => RAMP_CODES[s])];
    if (!avail.includes(rampAsset)) rampAsset = 'BTC';
    $('rampAsset').innerHTML = avail.map((s) => `<button type="button" data-a="${esc(s)}" class="${s === rampAsset ? 'on' : ''}">${esc(s)}</button>`).join('');
    [...$('rampFlow').children].forEach((b) => b.classList.toggle('on', b.dataset.f === rampFlow));
    const ad = A.addresses();
    const addr = ad ? (rampAsset === 'BTC' ? ad.btc : ad.eth) : '';
    $('rampAddr').textContent = addr;
    const go = $('rampGo');
    if (!R.hostApiKey) {
      go.classList.add('off'); go.removeAttribute('href');
      $('rampErr').textContent = 'Partner još nije podešen: operater treba upisati Ramp hostApiKey u config.js (vidi AKTIVACIJA.md).';
    } else {
      const base = isMain() ? R.url : R.testUrl;
      const q = new URLSearchParams({ hostApiKey: R.hostApiKey, hostAppName: R.hostAppName || 'Novčanik', userAddress: addr, enabledFlows: 'ONRAMP,OFFRAMP', defaultFlow: rampFlow, enabledCryptoAssets: RAMP_CODES[rampAsset] });
      if (R.hostLogoUrl) q.set('hostLogoUrl', R.hostLogoUrl);
      go.href = base + '?' + q.toString(); go.classList.remove('off'); $('rampErr').textContent = '';
    }
    go.textContent = (rampFlow === 'ONRAMP' ? 'Kupi ' : 'Prodaj ') + rampAsset + ' preko Rampa';
    $('rampNote').textContent = isMain()
      ? 'Otvara se Rampova stranica. Naknade, tečaj i provjeru identiteta određuje Ramp; mi ne vidimo tvoje podatke o plaćanju.'
      : 'Testni način: otvara se Rampovo testno okruženje. Za pravu kupnju prijeđi na mainnet u Postavkama.';
  }
  $('rampFlow').onclick = (e) => { const b = e.target.closest('button'); if (b) { rampFlow = b.dataset.f; renderRamp(); } };
  $('rampAsset').onclick = (e) => { const b = e.target.closest('button'); if (b) { rampAsset = b.dataset.a; renderRamp(); } };

  // ---------- Sažetak na početnoj ----------
  async function renderSummary() {
    $('fiatSummary').classList.toggle('hide', isMain());
    if (isMain()) return;
    const accs = await provider.accounts();
    const base = store.get('fiatbase', 'EUR');
    const total = totalIn(accs, base);
    const nonZero = accs.filter((a) => a.balance).map((a) => fmt(a.balance, a.currency));
    $('fiatSummary').innerHTML = `<div class="ico" style="background:#0b0b10">€$</div>
      <div class="nm"><b>Fiat računi</b><span class="muted">${esc(nonZero.length ? nonZero.slice(0, 3).join(' · ') : 'Sandbox · ' + accs.map((a) => a.currency).join(', '))}</span></div>
      <div class="amt">${total == null ? '—' : esc(fmt(total, base))}<small>ukupno</small></div>`;
  }
  function totalIn(accs, base) {
    let sum = 0;
    for (const a of accs) {
      if (!a.balance) continue;
      const r = F.crossRate(fx, null, a.currency, base);
      if (!r) return null;
      sum += F.fromMinor(a.balance, a.currency) * r;
    }
    return Math.round(sum * 10 ** F.decimals(base));
  }

  // ---------- Uvid ----------
  async function renderOverview() {
    const accs = await provider.accounts();
    const base = store.get('fiatbase', 'EUR');
    $('fiatBase').innerHTML = ALL_FIAT.map((c) => opt(c, c, base)).join('');
    const draw = () => {
      const total = totalIn(accs, base);
      $('fiatTotal').textContent = total == null ? '—' : fmt(total, base);
      $('fiatRateInfo').textContent = rateAge();
      $('fiatAccounts').innerHTML = accs.map((a) => {
        const r = a.currency !== base && a.balance ? F.crossRate(fx, null, a.currency, base) : null;
        return `<div class="asset"><div class="ico" style="background:#0b0b10">${esc(a.currency)}</div>
          <div class="nm"><b>${esc(F.CURRENCY_NAMES[a.currency] || a.currency)}</b><span class="muted">${r ? '≈ ' + esc(fmt(Math.round(F.fromMinor(a.balance, a.currency) * r * 10 ** F.decimals(base)), base)) : 'Račun u ' + esc(a.currency)}</span></div>
          <div class="amt">${esc(fmt(a.balance, a.currency))}</div></div>`;
      }).join('');
    };
    draw();
    const own = accs.map((a) => a.currency);
    $('depCur').innerHTML = own.map((c) => opt(c, c)).join('');
    const free = ALL_FIAT.filter((c) => !own.includes(c));
    $('newAccCur').innerHTML = free.map((c) => opt(c, `${c} — ${F.CURRENCY_NAMES[c]}`)).join('');
    $('openAccBtn').disabled = !free.length;
    await renderTxs();
    const err = await loadRates(false);
    draw();
    if (err) $('fiatRateInfo').textContent = rateAge() + ' · ' + err;
  }
  $('fiatBase').onchange = (e) => { store.set('fiatbase', e.target.value); renderOverview(); };
  $('openDepositBtn').onclick = () => { $('depositPanel').classList.toggle('hide'); $('accPanel').classList.add('hide'); };
  $('openAccBtn').onclick = () => { $('accPanel').classList.toggle('hide'); $('depositPanel').classList.add('hide'); };
  $('depBtn').onclick = async () => {
    $('depErr').textContent = '';
    try {
      const cur = $('depCur').value;
      await provider.deposit(cur, F.toMinor($('depAmt').value, cur));
      $('depAmt').value = ''; $('depositPanel').classList.add('hide');
      toast('Testna uplata knjižena'); renderOverview(); renderSummary();
    } catch (e) { $('depErr').textContent = errMsg(e); }
  };
  $('newAccBtn').onclick = async () => {
    $('accErr').textContent = '';
    try { await provider.openAccount($('newAccCur').value); $('accPanel').classList.add('hide'); toast('Račun otvoren'); renderOverview(); }
    catch (e) { $('accErr').textContent = errMsg(e); }
  };
  $('fiatTxFilter').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    txFilter = b.dataset.tf; [...$('fiatTxFilter').children].forEach((x) => x.classList.toggle('on', x === b));
    renderTxs();
  };
  async function renderTxs() {
    const txs = (await provider.transactions()).filter((t) => txFilter === 'all' || t.type === txFilter);
    $('fiatTxs').innerHTML = txs.length ? txs.map((t) => {
      const when = new Date(t.time).toLocaleString('hr-HR', { dateStyle: 'short', timeStyle: 'short' });
      let sub = when, val;
      if (t.type === 'payment') { sub += ' · ' + F.formatIban(t.iban) + (t.reference ? ' · ' + t.reference : ''); val = `<span class="out">${esc(fmt(t.amount, t.currency))}</span>`; }
      else if (t.type === 'fx') { sub += ` · tečaj ${t.rate.toLocaleString('hr-HR', { maximumFractionDigits: 4 })} · naknada ${fmt(t.fee, t.currency)}`; val = `${esc(fmt(t.amount, t.currency))}<br><span class="in">+${esc(fmt(t.received, t.to))}</span>`; }
      else { val = `<span class="in">+${esc(fmt(t.amount, t.currency))}</span>`; }
      return `<div class="tx"><div class="d"><b>${esc(t.title)}</b><div class="muted">${esc(sub)}</div></div><div class="v">${val}</div></div>`;
    }).join('') : '<p class="muted">Nema transakcija. Počni s testnom uplatom.</p>';
  }

  // ---------- Plaćanje ----------
  async function renderPay() {
    const accs = await provider.accounts();
    const cur = $('payFrom').value;
    $('payFrom').innerHTML = accs.map((a) => opt(a.currency, `${a.currency} · raspoloživo ${fmt(a.balance, a.currency)}`, cur || (accs.find((x) => x.balance) || accs[0]).currency)).join('');
    const recs = await provider.recipients();
    $('payRecipients').innerHTML = recs.length ? `<label>Spremljeni primatelji</label><div class="chips">${recs.map((r, i) => `<button type="button" data-r="${i}">${esc(r.name)}</button>`).join('')}</div>` : '';
    $('payRecipients').onclick = (e) => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      const r = recs[+b.dataset.r]; $('payName').value = r.name; $('payIban').value = F.formatIban(r.iban); ibanHint();
    };
  }
  function ibanHint() {
    const v = $('payIban').value; const c = F.cleanIban(v);
    $('ibanHint').textContent = !c ? '' : F.validateIban(c) ? '✓ IBAN je ispravan' : (c.length >= 15 ? 'IBAN nije ispravan — provjeri znamenke' : '');
  }
  $('payIban').oninput = ibanHint;
  $('payIban').onblur = () => { if (F.validateIban($('payIban').value)) $('payIban').value = F.formatIban($('payIban').value); };
  $('fiatPayForm').onsubmit = async (e) => {
    e.preventDefault(); $('payErr').textContent = '';
    try {
      const currency = $('payFrom').value;
      const amountMinor = F.toMinor($('payAmt').value, currency);
      if (!amountMinor) throw new Error('Iznos mora biti veći od nule');
      const name = $('payName').value.trim();
      if (name.length < 2) throw new Error('Upiši ime primatelja');
      if (!F.validateIban($('payIban').value)) throw new Error('IBAN nije ispravan');
      const acc = (await provider.accounts()).find((a) => a.currency === currency);
      if (acc.balance < amountMinor) throw new Error('Nedovoljno sredstava (raspoloživo ' + fmt(acc.balance, currency) + ')');
      payPending = { currency, amountMinor, name, iban: $('payIban').value, reference: $('payRef').value.trim(), saveRecipient: $('paySave').checked };
      const rows = [['Primatelj', name], ['IBAN', F.formatIban(payPending.iban)], ['Iznos', fmt(amountMinor, currency)], ['Opis', payPending.reference || '—'], ['Naknada', fmt(0, currency) + ' (sandbox)'], ['Način', 'SEPA prijenos (simulacija)']];
      $('payReviewBox').innerHTML = rows.map(([k, v]) => `<div><span>${esc(k)}</span><span${k === 'IBAN' ? ' class="mono"' : ''}>${esc(v)}</span></div>`).join('');
      $('fiatPayForm').classList.add('hide'); $('payReview').classList.remove('hide');
    } catch (err) { $('payErr').textContent = errMsg(err); }
  };
  $('payCancel').onclick = () => { payPending = null; $('payReview').classList.add('hide'); $('fiatPayForm').classList.remove('hide'); };
  $('payConfirm').onclick = async () => {
    if (!payPending) return;
    const btn = $('payConfirm'); busy(btn, true, 'Plaćam…'); $('payConfErr').textContent = '';
    try {
      const tx = await provider.pay(payPending);
      payPending = null;
      ['payName', 'payIban', 'payAmt', 'payRef'].forEach((id) => { $(id).value = ''; });
      $('paySave').checked = false; $('ibanHint').textContent = '';
      $('payReview').classList.add('hide');
      $('payDone').innerHTML = `<h3>Plaćanje izvršeno ✓</h3><p>${esc(fmt(-tx.amount, tx.currency))} → ${esc(tx.title)}</p><p class="mono muted">${esc(F.formatIban(tx.iban))}</p><p class="muted">Status: ${esc(tx.status)} · ID ${esc(tx.id)}</p><button type="button" id="payAgain" style="width:100%;margin-top:8px">Novo plaćanje</button>`;
      $('payDone').classList.remove('hide');
      $('payAgain').onclick = () => { $('payDone').classList.add('hide'); $('fiatPayForm').classList.remove('hide'); renderPay(); };
      renderSummary();
    } catch (err) { $('payConfErr').textContent = errMsg(err); }
    busy(btn, false);
  };

  // ---------- Konverzija ----------
  async function renderFx() {
    const accs = await provider.accounts();
    const own = accs.map((a) => a.currency);
    const fromList = isMain() ? ALL_FIAT : own;
    let from = $('fxFrom').value, to = $('fxTo').value;
    if (![...fromList, ...CRYPTO_SYMS].includes(from)) from = isMain() ? 'BTC' : own[0];
    if (!to || to === from) to = isMain() ? 'EUR' : (own.find((c) => c !== from) || 'USD');
    const group = (label, list, sel) => `<optgroup label="${esc(label)}">${list.map((c) => opt(c, c, sel)).join('')}</optgroup>`;
    $('fxFrom').innerHTML = group(isMain() ? 'Valute' : 'Moji računi', fromList, from) + group('Kripto', CRYPTO_SYMS, from);
    $('fxTo').innerHTML = group('Valute', ALL_FIAT, to) + group('Kripto', CRYPTO_SYMS, to);
    $('fxBtn').classList.toggle('hide', isMain());
    $('fxDone').classList.add('hide');
    await updateQuote();
    const err = await loadRates(false);
    if (err && !fx) $('fxErr').textContent = err;
    await updateQuote();
  }
  async function updateQuote() {
    clearInterval(fxTimer); fxQuote = null;
    $('fxErr').textContent = ''; $('fxBtn').disabled = true;
    const from = $('fxFrom').value, to = $('fxTo').value, raw = $('fxAmt').value.trim();
    const accs = await provider.accounts();
    const acc = accs.find((a) => a.currency === from);
    $('fxAvail').textContent = isMain() ? 'Kalkulator po tržišnom tečaju (informativno)' : acc ? 'Raspoloživo: ' + fmt(acc.balance, from) : 'Kripto iznos — samo izračun vrijednosti';
    const box = $('fxQuote');
    if (!raw || from === to) { box.classList.add('hide'); if (from === to) $('fxErr').textContent = 'Odaberi dvije različite valute'; return; }
    try {
      const rows = [];
      if (F.isFiat(from) && F.isFiat(to) && !isMain()) {
        const q = F.quote({ fx, crypto, from, to, amountMinor: F.toMinor(raw, from), feeBps: cfg.feeBps, quoteSeconds: cfg.quoteSeconds });
        fxQuote = q;
        rows.push(['Tečaj', `1 ${from} = ${q.rate.toLocaleString('hr-HR', { maximumFractionDigits: 4 })} ${to}`], ['Naknada (' + (cfg.feeBps / 100).toLocaleString('hr-HR') + ' %)', fmt(q.fee, from)], ['Dobivaš', fmt(q.receive, to)]);
        if (acc && acc.balance < q.amountMinor) $('fxErr').textContent = 'Nedovoljno sredstava na računu ' + from;
        else $('fxBtn').disabled = false;
        box.innerHTML = rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('') + '<div><span>Ponuda vrijedi još</span><b id="fxLeft"></b></div>';
        const tick = () => {
          const left = Math.max(0, Math.ceil((q.expires - Date.now()) / 1000));
          const el = $('fxLeft'); if (el) el.textContent = left + ' s';
          if (!left) { clearInterval(fxTimer); loadRates(true).then(updateQuote); }
        };
        tick(); fxTimer = setInterval(tick, 1000);
      } else {
        const amount = parseFloat(raw.replace(',', '.'));
        if (!(amount > 0)) throw new Error('Neispravan iznos');
        const r = F.crossRate(fx, crypto, from, to);
        if (!r) throw new Error('Nema tržišne cijene za ' + from + '/' + to);
        if (isMain() && F.isFiat(from) && F.isFiat(to)) rows.push(['Izvor', 'ECB tečaj, bez naknade']);
        const val = amount * r;
        const shown = F.isFiat(to) ? F.format(Math.round(val * 10 ** F.decimals(to)), to) : val.toLocaleString('hr-HR', { maximumFractionDigits: 8 }) + ' ' + to;
        rows.unshift(['Tržišni tečaj', `1 ${from} = ${r.toLocaleString('hr-HR', { maximumSignificantDigits: 8 })} ${to}`], ['Vrijednost', shown]);
        if (crypto && (!F.isFiat(from) || !F.isFiat(to))) rows.push(['Izvor', 'CoinGecko · ' + new Date(crypto.fetched).toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit' })]);
        box.innerHTML = rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
        if (!F.isFiat(from) || !F.isFiat(to)) $('fxErr').textContent = isMain() ? '' : 'Testnet novčići nemaju tržišnu vrijednost: ovo je izračun po cijeni pravih novčića.';
      }
      box.classList.remove('hide');
    } catch (e) { box.classList.add('hide'); $('fxErr').textContent = errMsg(e); }
  }
  $('fxFrom').onchange = $('fxTo').onchange = updateQuote;
  $('fxAmt').oninput = updateQuote;
  $('fxSwap').onclick = async () => {
    const f = $('fxFrom').value, t = $('fxTo').value;
    const own = (await provider.accounts()).map((a) => a.currency);
    if (![...own, ...CRYPTO_SYMS].includes(t)) { toast('Nemaš račun u ' + t + ' — otvori ga u Uvidu'); return; }
    $('fxFrom').value = t; $('fxTo').value = f; updateQuote();
  };
  $('fxBtn').onclick = async () => {
    if (!fxQuote) return;
    const btn = $('fxBtn'); busy(btn, true, 'Konvertiram…');
    try {
      const tx = await provider.convert(fxQuote);
      clearInterval(fxTimer);
      $('fxAmt').value = ''; $('fxQuote').classList.add('hide');
      $('fxDone').innerHTML = `<h3>Konverzija izvršena ✓</h3><p>${esc(fmt(-tx.amount, tx.currency))} → <b>${esc(fmt(tx.received, tx.to))}</b></p><p class="muted">Tečaj ${tx.rate.toLocaleString('hr-HR', { maximumFractionDigits: 4 })} · naknada ${esc(fmt(tx.fee, tx.currency))}</p>`;
      $('fxDone').classList.remove('hide');
      fxQuote = null; renderSummary();
      busy(btn, false); btn.disabled = true;
      $('fxAvail').textContent = 'Raspoloživo: ' + fmt((await provider.accounts()).find((a) => a.currency === tx.currency).balance, tx.currency);
      return;
    } catch (e) { $('fxErr').textContent = errMsg(e); if (/istekla/.test(e.message)) { await loadRates(true); updateQuote(); } }
    busy(btn, false);
  };

  // ---------- Postavke ----------
  function renderFiatSettings() {
    $('cfgFx').value = cfg.fxApi; $('cfgCg').value = cfg.cryptoApi;
    $('cfgFee').value = (cfg.feeBps / 100).toLocaleString('hr-HR');
  }
  $('saveFiatCfgBtn').onclick = () => {
    const fxApi = $('cfgFx').value.trim().replace(/\/+$/, ''), cryptoApi = $('cfgCg').value.trim().replace(/\/+$/, '');
    const fee = parseFloat($('cfgFee').value.replace(',', '.'));
    if (!/^https:\/\//.test(fxApi) || !/^https:\/\//.test(cryptoApi)) { $('fiatCfgMsg').textContent = 'Adrese moraju počinjati s https://'; return; }
    if (!(fee >= 0 && fee <= 10)) { $('fiatCfgMsg').textContent = 'Naknada mora biti između 0 i 10 %'; return; }
    cfg = { ...cfg, fxApi, cryptoApi, feeBps: Math.round(fee * 100) };
    store.set('fiatcfg', { fxApi, cryptoApi, feeBps: cfg.feeBps });
    $('fiatCfgMsg').textContent = 'Spremljeno.';
  };
  $('resetFiatBtn').onclick = async () => {
    const b = $('resetFiatBtn');
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Sigurno? Pritisni ponovno'; setTimeout(() => { delete b.dataset.sure; b.textContent = 'Obriši sandbox podatke'; }, 5000); return; }
    delete b.dataset.sure; b.textContent = 'Obriši sandbox podatke';
    await provider.wipe(); $('fiatCfgMsg').textContent = 'Sandbox računi i transakcije obrisani.'; renderSummary();
  };

  window.FiatUI = {
    onShow(name) {
      if (name !== 'fiat') clearInterval(fxTimer);
      if (name === 'fiat') setTab(tab);
      if (name === 'home') { renderSummary(); loadRates(false).then(renderSummary); }
      if (name === 'settings') renderFiatSettings();
    }
  };
  if (A.isUnlocked()) window.FiatUI.onShow('home');
}
