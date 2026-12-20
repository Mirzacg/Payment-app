/* Sučelje novčanika. Fraza je u memoriji samo dok je novčanik otključan. */
{
  const C = window.Core, E = window.ethers;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem('kn.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('kn.' + k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem('kn.' + k); } catch {} }
  };

  // ---------- Mreža (testnet / mainnet) ----------
  const APPCFG = window.APP_CONFIG || {};
  // Prijenos podataka iz starije verzije (bez oznake mreže) na testnet.
  for (const k of ['cfg', 'tokens', 'ethlog']) {
    const old = store.get(k, null);
    if (old != null && store.get(k + '.testnet', null) == null) { store.set(k + '.testnet', old); store.del(k); }
  }
  let network = store.get('network', APPCFG.defaultNetwork === 'mainnet' ? 'mainnet' : 'testnet');
  if (APPCFG.allowMainnet === false) network = 'testnet';
  const nk = (k) => k + '.' + network;
  const isMain = () => network === 'mainnet';
  const makeCfg = () => ({ ...C.NETWORKS[network], ...store.get(nk('cfg'), {}) });

  // ---------- Stanje ----------
  let cfg = makeCfg();
  let accs = null;         // računi za obje mreže (samo dok je otključano)
  let acc = null;          // računi aktivne mreže
  let pendingPhrase = null; // tijekom kreiranja/uvoza
  let balances = {};
  let sendAsset = 'BTC', recvAsset = 'BTC', feeKey = 'halfHourFee', sendMax = false, prepared = null;

  const userTokens = () => store.get(nk('tokens'), []);
  const tokens = () => [...cfg.tokens, ...userTokens()];
  const COLORS = { BTC: '#f7931a', ETH: '#627eea', USDC: '#2775ca', USDT: '#26a17b' };
  function assets() {
    return [
      { id: 'BTC', name: 'Bitcoin', net: isMain() ? 'Bitcoin mreža' : 'testnet4', unit: cfg.btcUnit },
      { id: 'ETH', name: 'Ethereum', net: isMain() ? 'Ethereum mreža' : 'Sepolia', unit: cfg.ethUnit },
      ...tokens().map((t) => ({ id: t.address, name: t.symbol, net: (isMain() ? 'Ethereum' : 'Sepolia') + ' · ERC-20', unit: t.symbol, token: t }))
    ];
  }
  // Približna vrijednost u EUR (CoinGecko cijene iz fiat modula), samo za prikaz na mainnetu.
  function eurValue(sym, amount) {
    const p = store.get('cgcache', null);
    const price = p && p[sym] && p[sym].EUR;
    if (!price || !window.Fiat) return null;
    return window.Fiat.format(Math.round(Number(amount) * price * 100), 'EUR');
  }
  const sentTo = () => store.get(nk('sentto'), []);
  function rememberSent(addr) { const l = sentTo(); const a = addr.toLowerCase(); if (!l.includes(a)) { l.push(a); store.set(nk('sentto'), l.slice(-500)); } }
  function applyNetwork() {
    cfg = makeCfg();
    acc = accs ? accs[network] : null;
    balances = {}; prepared = null;
    const b = $('netBadge');
    b.textContent = isMain() ? 'MAINNET' : 'TESTNET';
    b.classList.toggle('main', isMain());
    document.documentElement.dataset.net = network;
  }
  const assetById = (id) => assets().find((a) => a.id === id) || assets()[0];
  const symbolOf = (a) => (a.token ? a.token.symbol : a.id);

  // ---------- Navigacija ----------
  const AUTH_SCREENS = ['home', 'send', 'receive', 'fiat', 'history', 'settings'];
  function show(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('on', s.id === 's-' + name));
    const authed = AUTH_SCREENS.includes(name);
    $('hdr').classList.toggle('hide', !authed);
    $('nav').classList.toggle('hide', !authed);
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    window.scrollTo(0, 0);
    if (name === 'send') renderSend();
    if (name === 'receive') renderReceive();
    if (name === 'history') renderHistory();
    if (name === 'settings') renderSettings();
    if (window.FiatUI) window.FiatUI.onShow(name);
  }
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-go],[data-tab]');
    if (!t) return;
    if (t.dataset.tab) { e.preventDefault(); if (acc) show(t.dataset.tab); }
    else show(t.dataset.go);
  });

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2200);
  }
  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); toast((what || 'Tekst') + ' kopiran'); }
    catch { toast('Kopiranje nije dopušteno — označi i kopiraj ručno'); }
  }
  function busy(btn, on, label) {
    if (on) { btn.dataset.l = btn.textContent; btn.textContent = label || 'Pričekaj…'; btn.disabled = true; }
    else { btn.textContent = btn.dataset.l || btn.textContent; btn.disabled = false; }
  }
  const errMsg = (e) => {
    const m = (e && (e.shortMessage || e.reason || e.message)) || String(e);
    if (/insufficient funds/i.test(m)) return 'Nedovoljno ETH za iznos i naknadu';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Mreža nije dostupna. Provjeri internet ili adresu API-ja u Postavkama.';
    return m.length > 220 ? m.slice(0, 220) + '…' : m;
  };

  // ---------- Kreiranje ----------
  $('s-welcome').querySelector('[data-go=create]').addEventListener('click', () => {
    pendingPhrase = C.generateMnemonic();
    $('phraseWords').innerHTML = pendingPhrase.split(' ').map((w) => `<div>${esc(w)}</div>`).join('');
    $('phraseBox').classList.add('blur'); $('revealBtn').textContent = 'Prikaži riječi';
    $('savedChk').checked = false; $('toConfirmBtn').disabled = true;
  });
  $('revealBtn').onclick = () => {
    const b = $('phraseBox').classList.toggle('blur');
    $('revealBtn').textContent = b ? 'Prikaži riječi' : 'Sakrij riječi';
  };
  $('copyPhraseBtn').onclick = () => copy(pendingPhrase, 'Fraza');
  $('savedChk').onchange = (e) => { $('toConfirmBtn').disabled = !e.target.checked; };
  let confirmIdx = [];
  $('toConfirmBtn').onclick = () => {
    const n = pendingPhrase.split(' ').length, set = new Set();
    while (set.size < 3) set.add(Math.floor(Math.random() * n));
    confirmIdx = [...set].sort((a, b) => a - b);
    $('confirmFields').innerHTML = confirmIdx.map((i) => `<label for="cw${i}">Riječ broj ${i + 1}</label><input id="cw${i}" autocomplete="off" autocapitalize="off" spellcheck="false">`).join('');
    $('confirmErr').textContent = '';
    show('confirm');
  };
  $('confirmBtn').onclick = () => {
    const w = pendingPhrase.split(' ');
    const ok = confirmIdx.every((i) => $('cw' + i).value.trim().toLowerCase() === w[i]);
    if (!ok) { $('confirmErr').textContent = 'Riječi se ne podudaraju. Provjeri što si zapisao/la.'; return; }
    show('password');
  };

  // ---------- Uvoz ----------
  $('importBtn').onclick = () => {
    const p = C.normalizePhrase($('importPhrase').value);
    const n = p.split(' ').length;
    if (![12, 15, 18, 21, 24].includes(n) || !C.validateMnemonic(p)) { $('importErr').textContent = 'Fraza nije ispravna. Provjeri riječi i redoslijed.'; return; }
    $('importErr').textContent = ''; pendingPhrase = p; $('importPhrase').value = '';
    show('password');
  };

  // ---------- Lozinka i spremanje ----------
  $('savePwBtn').onclick = async () => {
    const a = $('pw1').value, b = $('pw2').value;
    if (a.length < 8) { $('pwErr').textContent = 'Lozinka mora imati najmanje 8 znakova.'; return; }
    if (a !== b) { $('pwErr').textContent = 'Lozinke se ne podudaraju.'; return; }
    $('pwErr').textContent = '';
    busy($('savePwBtn'), true, 'Šifriram…');
    try {
      const vault = await C.encryptPhrase(pendingPhrase, a);
      store.set('vault', vault);
      openWallet(pendingPhrase);
      pendingPhrase = null; $('pw1').value = $('pw2').value = '';
    } catch (e) { $('pwErr').textContent = errMsg(e); }
    busy($('savePwBtn'), false);
  };

  // ---------- Otključavanje / zaključavanje ----------
  $('unlockForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    busy(btn, true, 'Otključavam…');
    try {
      const phrase = await C.decryptPhrase(store.get('vault'), $('unlockPw').value);
      $('unlockPw').value = ''; $('unlockErr').textContent = '';
      openWallet(phrase);
    } catch (err) { $('unlockErr').textContent = errMsg(err); }
    busy(btn, false);
  };
  $('forgotBtn').onclick = () => {
    const box = $('forgotBtn');
    if (box.dataset.sure) { wipe(); return; }
    box.dataset.sure = 1; box.textContent = 'Sigurno? Pritisni ponovno za brisanje';
    setTimeout(() => { delete box.dataset.sure; box.textContent = 'Obriši i uvezi frazom'; }, 5000);
  };
  function openWallet(phrase) {
    accs = { testnet: C.deriveAccounts(phrase, C.NETWORKS.testnet), mainnet: C.deriveAccounts(phrase, C.NETWORKS.mainnet) };
    applyNetwork();
    show('home'); renderAssets(); refresh(); armLock();
  }
  function lock() {
    acc = null; accs = null; prepared = null; balances = {};
    $('shownPhrase').innerHTML = ''; $('sendDone').classList.add('hide');
    show('unlock');
  }
  function wipe() {
    for (const n of ['testnet', 'mainnet']) ['ethlog', 'tokens', 'sentto', 'cfg'].forEach((k) => store.del(k + '.' + n));
    ['vault', 'fiat'].forEach(store.del);
    acc = null; accs = null; show('welcome');
  }
  $('lockBtn').onclick = lock;
  let lockTimer;
  function armLock() {
    clearTimeout(lockTimer);
    if (acc) lockTimer = setTimeout(lock, (store.get('lockMin', 10)) * 60000);
  }
  ['pointerdown', 'keydown'].forEach((ev) => addEventListener(ev, armLock, { passive: true }));

  // ---------- Početna ----------
  function fmt(a, raw) {
    if (raw == null) return '…';
    if (a.id === 'BTC') return C.satsToBtc(raw);
    const s = E.formatUnits(raw, a.token ? a.token.decimals : 18);
    const [i, f = ''] = s.split('.'); const t = f.slice(0, 6).replace(/0+$/, '');
    return i + (t ? '.' + t : '');
  }
  function renderAssets() {
    $('homeLbl').textContent = isMain() ? 'Tvoja sredstva · pravi novac' : 'Testna sredstva · bez vrijednosti';
    $('faucetNote').classList.toggle('hide', isMain());
    $('buyNote').classList.toggle('hide', !isMain());
    $('assetList').innerHTML = assets().map((a) => {
      const b = balances[a.id];
      const pend = a.id === 'BTC' && b && b.pending ? `<small>+ ${esc(C.satsToBtc(b.pending))} na čekanju</small>` : '';
      const amt = b && b.error ? '<small>greška</small>' : esc(fmt(a, b ? b.value : null));
      const sym = symbolOf(a);
      return `<div class="asset"><div class="ico" style="background:${COLORS[sym] || '#4b5563'}">${esc(sym.slice(0, 4))}</div>
        <div class="nm"><b>${esc(a.name)}</b><span class="muted">${esc(a.net)}</span></div>
        <div class="amt">${amt} <small>${esc(a.unit)}</small>${pend}</div></div>`;
    }).join('');
  }
  async function refresh() {
    if (!acc) return;
    const btn = $('refreshBtn'); busy(btn, true, 'Osvježavam…');
    const jobs = assets().map(async (a) => {
      try {
        if (a.id === 'BTC') { const r = await C.Btc.balance(cfg, acc.btc.address); balances.BTC = { value: r.confirmed, pending: r.pending }; }
        else if (a.id === 'ETH') balances.ETH = { value: await C.Eth.balance(cfg, acc.eth.address) };
        else balances[a.id] = { value: await C.Eth.tokenBalance(cfg, a.token, acc.eth.address) };
      } catch (e) { balances[a.id] = { error: errMsg(e) }; }
      renderAssets();
    });
    await Promise.all(jobs);
    const errs = Object.values(balances).filter((b) => b.error);
    $('updated').textContent = errs.length ? 'Neka stanja nisu dohvaćena: ' + errs[0].error : 'Ažurirano u ' + new Date().toLocaleTimeString('hr-HR');
    busy(btn, false);
  }
  $('refreshBtn').onclick = refresh;

  // ---------- Slanje ----------
  function segButtons(el, current, onPick) {
    el.innerHTML = assets().map((a) => `<button type="button" data-a="${esc(a.id)}" class="${a.id === current ? 'on' : ''}">${esc(symbolOf(a))}</button>`).join('');
    el.onclick = (e) => { const b = e.target.closest('button'); if (b) onPick(b.dataset.a); };
  }
  function renderSend() {
    if (!assets().some((a) => a.id === sendAsset)) sendAsset = 'BTC';
    segButtons($('sendAssets'), sendAsset, (id) => { sendAsset = id; resetSend(); renderSend(); });
    const a = assetById(sendAsset);
    $('sendUnit').textContent = '(' + a.unit + ')';
    $('sendTo').placeholder = a.id === 'BTC' ? 'tb1q…' : '0x…';
    $('feeWrap').classList.toggle('hide', a.id !== 'BTC');
    const b = balances[a.id];
    $('sendAvail').textContent = b && !b.error ? 'Dostupno: ' + fmt(a, b.value) + ' ' + a.unit + (a.token ? ' · naknada se plaća u SepoliaETH' : '') : '';
  }
  function resetSend() {
    sendMax = false; prepared = null;
    $('sendForm').classList.remove('hide'); $('sendReview').classList.add('hide'); $('sendDone').classList.add('hide');
    $('sendErr').textContent = ''; $('confirmSendErr').textContent = '';
  }
  $('sendAmt').oninput = () => { sendMax = false; };
  $('maxBtn').onclick = () => { sendMax = true; $('sendAmt').value = 'MAX'; };
  $('feeSeg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    feeKey = b.dataset.f; [...$('feeSeg').children].forEach((x) => x.classList.toggle('on', x === b));
  };
  $('sendForm').onsubmit = async (e) => {
    e.preventDefault();
    $('sendErr').textContent = '';
    const a = assetById(sendAsset), to = $('sendTo').value.trim(), amt = $('sendAmt').value;
    const btn = $('reviewBtn'); busy(btn, true, 'Pripremam…');
    try {
      if (!sendMax && !(parseFloat(String(amt).replace(',', '.')) > 0)) throw new Error('Upiši iznos veći od nule');
      let rows;
      if (a.id === 'BTC') {
        if (to.toLowerCase() === acc.btc.address) throw new Error('To je tvoja vlastita adresa');
        const fees = await C.Btc.fees(cfg);
        const rate = Math.max(1, Number(fees[feeKey]) || 1);
        const p = await C.Btc.prepare(cfg, acc.btc, to, amt, rate, sendMax);
        prepared = { kind: 'btc', p };
        const u = cfg.btcUnit;
        rows = [['Šalješ', C.satsToBtc(p.send) + ' ' + u], ['Primatelj', to], ['Naknada', `${C.satsToBtc(p.fee)} ${u} (${rate} sat/vB)`], ['Ukupno', C.satsToBtc(p.send + p.fee) + ' ' + u], ['Mreža', cfg.btcName]];
        if (isMain()) { const v = eurValue('BTC', C.satsToBtc(p.send + p.fee)); if (v) rows.splice(4, 0, ['Vrijednost (približno)', v]); }
      } else {
        if (E.isAddress(to) && E.getAddress(to) === acc.eth.address) throw new Error('To je tvoja vlastita adresa');
        const p = await C.Eth.prepare(cfg, acc.eth.wallet, a.token || null, to, amt, sendMax);
        prepared = { kind: 'eth', p, asset: a };
        const unit = a.unit;
        rows = [['Šalješ', fmt(a, p.amount) + ' ' + unit], ['Primatelj', E.getAddress(to)], ['Najveća naknada', fmtEth(p.gasCost) + ' ' + cfg.ethUnit], ['Mreža', isMain() ? 'Ethereum' : 'Ethereum Sepolia']];
        if (!a.token) rows.splice(3, 0, ['Ukupno (najviše)', fmtEth(p.amount + p.gasCost) + ' ' + cfg.ethUnit]);
        if (isMain()) { const v = eurValue(symbolOf(a), fmt(a, p.amount)); if (v) rows.splice(1, 0, ['Vrijednost (približno)', v]); }
      }
      $('reviewBox').innerHTML = rows.map(([k, v]) => `<div><span>${esc(k)}</span><span${k === 'Primatelj' ? ' class="mono"' : ''}>${esc(v)}</span></div>`).join('');
      const first = !sentTo().includes(to.toLowerCase());
      $('reviewWarn').innerHTML = isMain()
        ? `<b>Pravi novac.</b> Transakcija je nepovratna. Usporedi prvih i zadnjih 6 znakova adrese s primateljem${first ? '. <b>Prvo slanje na ovu adresu</b>: razmisli o malom probnom iznosu.' : '.'}`
        : 'Testna mreža: novčići nemaju vrijednost. Poslana transakcija se ne može poništiti.';
      $('ackWrap').classList.toggle('hide', !isMain());
      $('ackChk').checked = false;
      $('confirmSendBtn').disabled = isMain();
      $('sendForm').classList.add('hide'); $('sendReview').classList.remove('hide');
    } catch (err) { $('sendErr').textContent = errMsg(err); }
    busy(btn, false);
  };
  const fmtEth = (wei) => { const s = E.formatEther(wei); const [i, f = ''] = s.split('.'); const t = f.slice(0, 8).replace(/0+$/, ''); return i + (t ? '.' + t : ''); };
  $('cancelSendBtn').onclick = resetSend;
  $('confirmSendBtn').onclick = async () => {
    if (!prepared) return;
    const btn = $('confirmSendBtn'); busy(btn, true, 'Šaljem…'); $('confirmSendErr').textContent = '';
    try {
      let link, id;
      if (prepared.kind === 'btc') {
        id = await C.Btc.broadcast(cfg, prepared.p.tx.hex);
        id = /^[0-9a-f]{64}$/i.test(String(id).trim()) ? String(id).trim() : prepared.p.tx.txid;
        link = `${cfg.btcExplorer}/tx/${id}`;
      } else {
        id = await C.Eth.send(prepared.p);
        link = `${cfg.ethExplorer}/tx/${id}`;
        const log = store.get(nk('ethlog'), []);
        log.unshift({ hash: id, to: $('sendTo').value.trim(), amount: fmt(prepared.asset, prepared.p.amount), unit: prepared.asset.unit, time: Date.now() });
        store.set(nk('ethlog'), log.slice(0, 100));
      }
      rememberSent($('sendTo').value.trim());
      prepared = null; $('sendTo').value = ''; $('sendAmt').value = ''; sendMax = false;
      $('sendReview').classList.add('hide');
      $('sendDone').innerHTML = `<h3>Poslano ✓</h3><p>Transakcija je predana mreži. Potvrda obično stigne za nekoliko minuta.</p>
        <p class="mono">${esc(id)}</p><p><a href="${esc(link)}" target="_blank" rel="noopener">Prati transakciju u pregledniku blokova</a></p>
        <button type="button" id="newSendBtn" style="width:100%;margin-top:8px">Novo plaćanje</button>`;
      $('sendDone').classList.remove('hide');
      $('newSendBtn').onclick = resetSend;
      setTimeout(refresh, 4000);
    } catch (err) { $('confirmSendErr').textContent = errMsg(err); }
    busy(btn, false);
  };

  // ---------- Primanje / zahtjev za plaćanje ----------
  function qrSvg(text) {
    const q = window.qrcode(0, 'M'); q.addData(text); q.make();
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  }
  function renderReceive() {
    if (!assets().some((a) => a.id === recvAsset)) recvAsset = 'BTC';
    segButtons($('recvAssets'), recvAsset, (id) => { recvAsset = id; renderReceive(); });
    const a = assetById(recvAsset);
    const addr = a.id === 'BTC' ? acc.btc.address : acc.eth.address;
    const kind = a.id === 'BTC' ? 'BTC' : (a.token ? 'TOKEN' : 'ETH');
    const amt = $('reqAmt').value.trim();
    let uri, amtErr = '';
    try {
      if (amt && !(parseFloat(amt.replace(',', '.')) > 0)) throw 0;
      uri = C.paymentUri(kind, addr, amt, a.token, cfg);
    } catch { amtErr = 'Neispravan iznos'; uri = C.paymentUri(kind, addr, '', a.token, cfg); }
    // Bez iznosa QR sadrži samo adresu (najšira podrška među novčanicima); s iznosom puni zahtjev za plaćanje.
    $('qrBox').innerHTML = qrSvg(amt && !amtErr ? uri : addr);
    $('recvAddr').textContent = addr;
    $('recvUri').textContent = amtErr || (amt ? uri : '');
    $('recvNote').textContent = isMain()
      ? (a.id === 'BTC' ? 'Prima samo Bitcoin na Bitcoin mreži.' : 'Prima ETH i ERC-20 tokene samo na Ethereum mreži. Ne šalji s drugih mreža (BSC, Tron, Polygon…).')
      : (a.id === 'BTC' ? 'Šalji samo testnet4 BTC na ovu adresu.' : 'Ista adresa prima SepoliaETH i sve ERC-20 tokene na Sepoliji.');
    $('copyAddrBtn').onclick = () => copy(addr, 'Adresa');
    $('copyUriBtn').onclick = () => copy(uri, 'Zahtjev');
  }
  $('reqAmt').oninput = () => acc && renderReceive();

  // ---------- Povijest ----------
  let histTab = 'btc';
  $('histSeg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    histTab = b.dataset.h; [...$('histSeg').children].forEach((x) => x.classList.toggle('on', x === b));
    renderHistory();
  };
  async function renderHistory() {
    const el = $('histList');
    if (histTab === 'eth') {
      const log = store.get(nk('ethlog'), []);
      el.innerHTML = (log.length ? log.map((t) => `<div class="tx"><div class="d"><b>Poslano</b><div class="muted">${esc(new Date(t.time).toLocaleString('hr-HR'))} · <span class="mono">${esc(t.to.slice(0, 10))}…</span></div>
        <a href="${esc(cfg.ethExplorer)}/tx/${esc(t.hash)}" target="_blank" rel="noopener">Detalji</a></div><div class="v">−${esc(t.amount)} ${esc(t.unit)}</div></div>`).join('')
        : '<p class="muted">Još nema plaćanja poslanih iz ove aplikacije.</p>') +
        `<p style="margin-top:14px"><a href="${esc(cfg.ethExplorer)}/address/${esc(acc.eth.address)}" target="_blank" rel="noopener">Sve transakcije (i primljene) na Etherscanu</a></p>`;
      return;
    }
    el.innerHTML = '<p class="muted">Učitavam…</p>';
    try {
      const txs = await C.Btc.txs(cfg, acc.btc.address);
      el.innerHTML = txs.length ? txs.map((t) => {
        const inc = t.delta > 0n;
        return `<div class="tx"><div class="d"><b>${inc ? 'Primljeno' : 'Poslano'}</b><div class="muted">${t.confirmed ? esc(new Date(t.time * 1000).toLocaleString('hr-HR')) : 'Na čekanju'}</div>
          <a href="${esc(cfg.btcExplorer)}/tx/${esc(t.txid)}" target="_blank" rel="noopener">Detalji</a></div>
          <div class="v ${inc ? 'in' : ''}">${inc ? '+' : ''}${esc(C.satsToBtc(t.delta))} ${esc(cfg.btcUnit)}</div></div>`;
      }).join('') : '<p class="muted">Još nema transakcija.</p>';
    } catch (e) { el.innerHTML = `<p class="err">${esc(errMsg(e))}</p>`; }
  }

  // ---------- Postavke ----------
  function renderSettings() {
    $('cfgBtc').value = cfg.btcApi; $('cfgEth').value = cfg.ethRpc;
    $('netSet').classList.toggle('hide', APPCFG.allowMainnet === false);
    [...$('netSeg').children].forEach((b) => b.classList.toggle('on', b.dataset.n === network));
    $('mainAck').classList.add('hide');
    $('faucetSet').classList.toggle('hide', isMain());
    $('netsTitle').textContent = 'Mrežne adrese (' + cfg.label + ')';
    $('cfgBtcLbl').textContent = cfg.btcName + ' API (Esplora)';
    $('cfgEthLbl').textContent = 'Ethereum ' + cfg.ethName + ' RPC';
    $('tokHelp').textContent = isMain() ? 'Dodaj ERC-20 token na Ethereumu upisom adrese ugovora. Adresu provjeri na službenoj stranici tokena: lažni tokeni s istim imenom su česti.' : 'Npr. testni USDT ili vlastiti token na Sepoliji. Upiši adresu ugovora.';
    const L = APPCFG.legal || {};
    $('legalLinks').innerHTML = [L.privacyUrl && `<a href="${esc(L.privacyUrl)}" target="_blank" rel="noopener">Pravila privatnosti</a>`, L.termsUrl && `<a href="${esc(L.termsUrl)}" target="_blank" rel="noopener">Uvjeti korištenja</a>`, L.supportEmail && `Podrška: <span class="mono">${esc(L.supportEmail)}</span>`].filter(Boolean).join(' · ');
    $('lockMin').value = String(store.get('lockMin', 10));
    $('tokList').innerHTML = userTokens().map((t, i) => `<div class="tx"><div class="d"><b>${esc(t.symbol)}</b><div class="mono muted">${esc(t.address)}</div></div><button data-rm="${i}">Ukloni</button></div>`).join('');
  }
  $('tokList').onclick = (e) => {
    const b = e.target.closest('[data-rm]'); if (!b) return;
    const list = userTokens(); list.splice(+b.dataset.rm, 1); store.set(nk('tokens'), list);
    renderSettings(); renderAssets();
  };
  $('addTokBtn').onclick = async () => {
    const a = $('tokAddr').value.trim(); $('tokErr').textContent = '';
    if (!E.isAddress(a)) { $('tokErr').textContent = 'Neispravna adresa ugovora'; return; }
    if (tokens().some((t) => t.address.toLowerCase() === a.toLowerCase())) { $('tokErr').textContent = 'Token je već dodan'; return; }
    const btn = $('addTokBtn'); busy(btn, true, '…');
    try {
      await C.Eth.checkChain(cfg);
      const info = await C.Eth.tokenInfo(cfg, a);
      store.set(nk('tokens'), [...userTokens(), info]);
      $('tokAddr').value = ''; renderSettings(); renderAssets(); refresh(); toast(info.symbol + ' dodan');
    } catch (e) { $('tokErr').textContent = 'Nije ERC-20 token na mreži ' + cfg.ethName + ': ' + errMsg(e); }
    busy(btn, false);
  };
  $('saveCfgBtn').onclick = () => {
    const b = $('cfgBtc').value.trim().replace(/\/+$/, ''), r = $('cfgEth').value.trim();
    if (!/^https:\/\//.test(b) || !/^https:\/\//.test(r)) { $('cfgMsg').textContent = 'Adrese moraju počinjati s https://'; return; }
    store.set(nk('cfg'), { btcApi: b, ethRpc: r });
    cfg = makeCfg();
    $('cfgMsg').textContent = 'Spremljeno.'; refresh();
  };
  $('resetCfgBtn').onclick = () => { store.del(nk('cfg')); cfg = makeCfg(); renderSettings(); $('cfgMsg').textContent = 'Vraćeno na zadano.'; refresh(); };
  $('lockMin').onchange = (e) => { store.set('lockMin', +e.target.value); armLock(); };
  $('showPhraseBtn').onclick = async () => {
    $('showErr').textContent = '';
    if ($('shownPhrase').innerHTML) { $('shownPhrase').innerHTML = ''; $('showPhraseBtn').textContent = 'Prikaži'; return; }
    const btn = $('showPhraseBtn'); busy(btn, true, '…');
    try {
      const p = await C.decryptPhrase(store.get('vault'), $('showPw').value);
      $('showPw').value = '';
      $('shownPhrase').innerHTML = `<div class="words">${p.split(' ').map((w) => `<div>${esc(w)}</div>`).join('')}</div>`;
      busy(btn, false); btn.textContent = 'Sakrij';
      return;
    } catch (e) { $('showErr').textContent = errMsg(e); }
    busy(btn, false);
  };
  $('delBtn').onclick = () => {
    if ($('delConfirm').value.trim() !== 'OBRIŠI') { toast('Za potvrdu upiši OBRIŠI'); return; }
    $('delConfirm').value = ''; wipe(); toast('Novčanik obrisan s uređaja');
  };

  function setNetwork(n) {
    network = n; store.set('network', n); applyNetwork();
    resetSend(); toast(isMain() ? 'Mainnet: pravi novac' : 'Testnet: testni novčići');
    show('home'); renderAssets(); refresh();
  }
  $('netSeg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b || b.dataset.n === network) return;
    if (b.dataset.n === 'mainnet') { $('mainAck').classList.remove('hide'); $('mainAckChk').checked = false; $('mainGoBtn').disabled = true; return; }
    setNetwork('testnet');
  };
  $('mainAckChk').onchange = (e) => { $('mainGoBtn').disabled = !e.target.checked; };
  $('mainGoBtn').onclick = () => setNetwork('mainnet');
  $('ackChk').onchange = (e) => { $('confirmSendBtn').disabled = !e.target.checked; };

  window.App = { store, toast, busy, esc, errMsg, copy, show, isUnlocked: () => !!acc, network: () => network, cfg: () => cfg, addresses: () => acc && { btc: acc.btc.address, eth: acc.eth.address }, tokens: () => tokens() };

  // ---------- Pokretanje ----------
  applyNetwork();
  show(store.get('vault') ? 'unlock' : 'welcome');
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
