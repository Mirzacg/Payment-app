/*
 * Jezgra novčanika — bez DOM-a, radi u pregledniku i u Node.js (za testove).
 * Mreže: Bitcoin testnet4 (BIP84, P2WPKH) i Ethereum Sepolia (ETH + ERC-20).
 * SAMO TESTNE MREŽE. Ne koristiti za pravi novac.
 */
(function (root) {
  'use strict';
  const ethers = root.ethers || (typeof require !== 'undefined' ? require('ethers') : null);
  if (!ethers) throw new Error('ethers nije učitan');
  const { getBytes, hexlify, concat, sha256, ripemd160 } = ethers;

  // ---------- Mreže ----------
  const NETWORKS = {
    testnet: {
      network: 'testnet', label: 'Testnet',
      btcName: 'Bitcoin testnet4', btcUnit: 'tBTC', hrp: 'tb', coin: 1, p2pkh: 0x6f, p2sh: 0xc4,
      btcApi: 'https://mempool.space/testnet4/api', btcExplorer: 'https://mempool.space/testnet4',
      ethName: 'Sepolia', ethUnit: 'SepoliaETH', ethChainId: 11155111,
      ethRpc: 'https://ethereum-sepolia-rpc.publicnode.com', ethExplorer: 'https://sepolia.etherscan.io',
      tokens: [
        // Službeni Circle USDC na Sepoliji
        { symbol: 'USDC', address: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', decimals: 6 }
      ]
    },
    mainnet: {
      network: 'mainnet', label: 'Mainnet',
      btcName: 'Bitcoin', btcUnit: 'BTC', hrp: 'bc', coin: 0, p2pkh: 0x00, p2sh: 0x05,
      btcApi: 'https://mempool.space/api', btcExplorer: 'https://mempool.space',
      ethName: 'Ethereum', ethUnit: 'ETH', ethChainId: 1,
      ethRpc: 'https://ethereum-rpc.publicnode.com', ethExplorer: 'https://etherscan.io',
      tokens: [
        { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
        { symbol: 'USDT', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 }
      ]
    }
  };
  const DEFAULTS = NETWORKS.testnet; // zadržano zbog kompatibilnosti
  const btcPath = (cfg) => `m/84'/${cfg.coin}'/0'/0/0`; // BIP84
  const BTC_PATH = btcPath(NETWORKS.testnet);
  const ETH_PATH = "m/44'/60'/0'/0/0";
  const ERC20_ABI = [
    'function balanceOf(address) view returns (uint256)',
    'function transfer(address to, uint256 amount) returns (bool)',
    'function decimals() view returns (uint8)',
    'function symbol() view returns (string)'
  ];

  // ---------- Pomoćne funkcije za bajtove ----------
  const u8 = (x) => (x instanceof Uint8Array ? x : getBytes(x));
  const dsha = (b) => getBytes(sha256(sha256(b)));
  const hash160 = (b) => getBytes(ripemd160(sha256(b)));
  const reverse = (b) => Uint8Array.from(u8(b)).reverse();
  function le32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; }
  function le64(n) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b; }
  function varint(n) {
    if (n < 0xfd) return Uint8Array.of(n);
    if (n <= 0xffff) return Uint8Array.of(0xfd, n & 0xff, n >> 8);
    return getBytes(concat([Uint8Array.of(0xfe), le32(n)]));
  }
  const cat = (arr) => getBytes(concat(arr));

  // ---------- Bech32 / Bech32m (BIP173 / BIP350) ----------
  const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  function polymod(values) {
    const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    let chk = 1;
    for (const v of values) {
      const b = chk >> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let i = 0; i < 5; i++) if ((b >> i) & 1) chk ^= G[i];
    }
    return chk;
  }
  const hrpExpand = (h) => [...[...h].map((c) => c.charCodeAt(0) >> 5), 0, ...[...h].map((c) => c.charCodeAt(0) & 31)];
  const BECH32 = 1, BECH32M = 0x2bc830a3;
  function convertBits(data, from, to, pad) {
    let acc = 0, bits = 0; const out = []; const maxv = (1 << to) - 1;
    for (const v of data) {
      if (v < 0 || v >> from) return null;
      acc = (acc << from) | v; bits += from;
      while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
    }
    if (pad) { if (bits) out.push((acc << (to - bits)) & maxv); }
    else if (bits >= from || ((acc << (to - bits)) & maxv)) return null;
    return out;
  }
  function segwitEncode(hrp, version, program) {
    const data = [version, ...convertBits(program, 8, 5, true)];
    const c = version === 0 ? BECH32 : BECH32M;
    const mod = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ c;
    const checksum = [0, 1, 2, 3, 4, 5].map((i) => (mod >> (5 * (5 - i))) & 31);
    return hrp + '1' + [...data, ...checksum].map((d) => CHARSET[d]).join('');
  }
  function segwitDecode(hrp, addr) {
    if (addr !== addr.toLowerCase() && addr !== addr.toUpperCase()) return null;
    addr = addr.toLowerCase();
    const pos = addr.lastIndexOf('1');
    if (pos < 1 || pos + 7 > addr.length || addr.length > 90) return null;
    if (addr.slice(0, pos) !== hrp) return null;
    const data = [];
    for (const ch of addr.slice(pos + 1)) { const d = CHARSET.indexOf(ch); if (d < 0) return null; data.push(d); }
    const pm = polymod([...hrpExpand(hrp), ...data]);
    const version = data[0];
    if (pm !== (version === 0 ? BECH32 : BECH32M)) return null;
    const prog = convertBits(data.slice(1, -6), 5, 8, false);
    if (!prog || prog.length < 2 || prog.length > 40 || version > 16) return null;
    if (version === 0 && prog.length !== 20 && prog.length !== 32) return null;
    return { version, program: Uint8Array.from(prog) };
  }

  // ---------- Base58Check (stare testnet adrese m/n/2) ----------
  function base58CheckDecode(addr) {
    try {
      let hex = ethers.decodeBase58(addr).toString(16);
      let lead = 0; for (const c of addr) { if (c === '1') lead++; else break; }
      hex = '00'.repeat(lead) + hex.padStart(hex.length + (hex.length % 2), '0');
      const b = getBytes('0x' + hex);
      if (b.length !== 25) return null;
      const chk = dsha(b.slice(0, 21)).slice(0, 4);
      if (!chk.every((v, i) => v === b[21 + i])) return null;
      return { version: b[0], payload: b.slice(1, 21) };
    } catch { return null; }
  }

  /** Iz BTC adrese (za mrežu cfg) napravi scriptPubKey. Vraća null ako adresa nije valjana. */
  function btcScriptFromAddress(addr, cfg) {
    cfg = cfg || NETWORKS.testnet;
    addr = (addr || '').trim();
    const sw = segwitDecode(cfg.hrp, addr);
    if (sw) {
      const op = sw.version === 0 ? 0x00 : 0x50 + sw.version;
      return cat([Uint8Array.of(op, sw.program.length), sw.program]);
    }
    const b58 = base58CheckDecode(addr);
    if (b58 && b58.version === cfg.p2pkh) return cat([Uint8Array.of(0x76, 0xa9, 0x14), b58.payload, Uint8Array.of(0x88, 0xac)]);
    if (b58 && b58.version === cfg.p2sh) return cat([Uint8Array.of(0xa9, 0x14), b58.payload, Uint8Array.of(0x87)]);
    return null;
  }
  const isBtcAddress = (a, cfg) => !!btcScriptFromAddress(a, cfg);

  // ---------- Ključevi ----------
  function generateMnemonic() {
    return ethers.Mnemonic.fromEntropy(ethers.randomBytes(16)).phrase; // 12 riječi
  }
  function validateMnemonic(phrase) {
    return ethers.Mnemonic.isValidMnemonic(normalizePhrase(phrase));
  }
  const normalizePhrase = (p) => (p || '').trim().toLowerCase().split(/\s+/).join(' ');

  function deriveAccounts(phrase, cfg) {
    cfg = cfg || NETWORKS.testnet;
    phrase = normalizePhrase(phrase);
    const btcNode = ethers.HDNodeWallet.fromPhrase(phrase, '', btcPath(cfg));
    const pub = getBytes(btcNode.publicKey); // komprimirani, 33 bajta
    const h160 = hash160(pub);
    const ethWallet = ethers.HDNodeWallet.fromPhrase(phrase, '', ETH_PATH);
    return {
      btc: { address: segwitEncode(cfg.hrp, 0, h160), privateKey: btcNode.privateKey, publicKey: hexlify(pub), hash160: hexlify(h160) },
      eth: { address: ethWallet.address, wallet: ethWallet }
    };
  }

  // ---------- Šifriranje fraze (PBKDF2 + AES-GCM) ----------
  const subtle = () => (root.crypto && root.crypto.subtle) || require('crypto').webcrypto.subtle;
  const rnd = (n) => ethers.randomBytes(n);
  const ITER = 310000;
  async function deriveKey(password, salt, iter) {
    const base = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encryptPhrase(phrase, password) {
    const salt = rnd(16), iv = rnd(12);
    const key = await deriveKey(password, salt, ITER);
    const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(normalizePhrase(phrase))));
    return { v: 1, iter: ITER, salt: hexlify(salt), iv: hexlify(iv), ct: hexlify(ct) };
  }
  async function decryptPhrase(blob, password) {
    const key = await deriveKey(password, getBytes(blob.salt), blob.iter);
    try {
      const pt = await subtle().decrypt({ name: 'AES-GCM', iv: getBytes(blob.iv) }, key, getBytes(blob.ct));
      return new TextDecoder().decode(pt);
    } catch { throw new Error('Pogrešna lozinka'); }
  }

  // ---------- Bitcoin: iznosi ----------
  const SATS = 100000000n;
  function btcToSats(str) {
    str = String(str).trim().replace(',', '.');
    if (!/^\d*(\.\d{0,8})?$/.test(str) || str === '' || str === '.') throw new Error('Neispravan iznos');
    const [i, f = ''] = str.split('.');
    return BigInt(i || '0') * SATS + BigInt((f + '00000000').slice(0, 8));
  }
  function satsToBtc(s) {
    s = BigInt(s); const neg = s < 0n; if (neg) s = -s;
    const f = (s % SATS).toString().padStart(8, '0').replace(/0+$/, '');
    return (neg ? '-' : '') + (s / SATS).toString() + (f ? '.' + f : '');
  }

  // ---------- Bitcoin: gradnja i potpis transakcije (BIP143) ----------
  const DUST = 546n;
  const vsizeEstimate = (nIn, nOut) => Math.ceil(11 + 68 * nIn + 43 * nOut);

  /**
   * Odabir ulaza. utxos: [{txid, vout, value}], amount/feeRate u sat (BigInt / broj).
   * sendMax: pošalji sve minus naknada.
   */
  function selectCoins(utxos, amount, feeRate, sendMax) {
    const sorted = [...utxos].sort((a, b) => b.value - a.value);
    if (sendMax) {
      const total = sorted.reduce((s, u) => s + BigInt(u.value), 0n);
      const fee = BigInt(Math.ceil(vsizeEstimate(sorted.length, 1) * feeRate));
      const send = total - fee;
      if (send < DUST) throw new Error('Premalo sredstava za naknadu');
      return { inputs: sorted, send, change: 0n, fee };
    }
    const inputs = []; let total = 0n;
    for (const u of sorted) {
      inputs.push(u); total += BigInt(u.value);
      const feeWithChange = BigInt(Math.ceil(vsizeEstimate(inputs.length, 2) * feeRate));
      if (total >= amount + feeWithChange) {
        const change = total - amount - feeWithChange;
        if (change >= DUST) return { inputs, send: amount, change, fee: feeWithChange };
        // ostatak je "prašina" — pripada naknadi
        return { inputs, send: amount, change: 0n, fee: total - amount };
      }
    }
    throw new Error('Nedovoljno sredstava (uključujući naknadu)');
  }

  function serializeOutputs(outputs) {
    return cat(outputs.map((o) => cat([le64(o.value), varint(o.script.length), o.script])));
  }

  /**
   * Gradi i potpisuje P2WPKH transakciju.
   * account: { privateKey, publicKey, hash160 }; inputs: [{txid, vout, value}]; outputs: [{script, value(BigInt)}]
   */
  function buildSignedBtcTx(account, inputs, outputs) {
    const version = le32(2), locktime = le32(0), sequence = le32(0xfffffffd); // RBF uključen
    const outpoints = inputs.map((i) => cat([reverse(getBytes('0x' + i.txid)), le32(i.vout)]));
    const hashPrevouts = dsha(cat(outpoints));
    const hashSequence = dsha(cat(inputs.map(() => sequence)));
    const outsSer = serializeOutputs(outputs);
    const hashOutputs = dsha(outsSer);
    const scriptCode = cat([Uint8Array.of(0x19, 0x76, 0xa9, 0x14), getBytes(account.hash160), Uint8Array.of(0x88, 0xac)]);
    const key = new ethers.SigningKey(account.privateKey);
    const pub = getBytes(account.publicKey);

    const witnesses = inputs.map((inp, idx) => {
      const preimage = cat([version, hashPrevouts, hashSequence, outpoints[idx], scriptCode, le64(inp.value), sequence, hashOutputs, locktime, le32(1)]);
      const digest = dsha(preimage);
      const sig = key.sign(digest);
      const der = cat([derEncode(getBytes(sig.r), getBytes(sig.s)), Uint8Array.of(0x01)]); // SIGHASH_ALL
      return cat([Uint8Array.of(0x02), varint(der.length), der, varint(pub.length), pub]);
    });

    const insSer = cat(inputs.map((_, idx) => cat([outpoints[idx], Uint8Array.of(0x00), sequence])));
    const body = cat([varint(inputs.length), insSer, varint(outputs.length), outsSer]);
    const raw = cat([version, Uint8Array.of(0x00, 0x01), body, ...witnesses, locktime]);
    const legacy = cat([version, body, locktime]);
    const txid = hexlify(reverse(dsha(legacy))).slice(2);
    return { hex: hexlify(raw).slice(2), txid, vsize: Math.ceil((legacy.length * 3 + raw.length) / 4) };
  }

  function derEncode(r, s) {
    const norm = (x) => { let i = 0; while (i < x.length - 1 && x[i] === 0 && !(x[i + 1] & 0x80)) i++; x = x.slice(i); return x[0] & 0x80 ? cat([Uint8Array.of(0), x]) : x; };
    const R = norm(r), S = norm(s);
    return cat([Uint8Array.of(0x30, 4 + R.length + S.length, 0x02, R.length), R, Uint8Array.of(0x02, S.length), S]);
  }

  // ---------- Bitcoin: mrežni pozivi (mempool.space) ----------
  async function http(url, opts) {
    const r = await fetch(url, opts);
    const text = await r.text();
    if (!r.ok) throw new Error(text || ('HTTP ' + r.status));
    try { return JSON.parse(text); } catch { return text; }
  }
  const Btc = {
    async balance(cfg, address) {
      const d = await http(`${cfg.btcApi}/address/${address}`);
      const c = d.chain_stats, m = d.mempool_stats;
      return {
        confirmed: BigInt(c.funded_txo_sum - c.spent_txo_sum),
        pending: BigInt(m.funded_txo_sum - m.spent_txo_sum)
      };
    },
    utxos: (cfg, address) => http(`${cfg.btcApi}/address/${address}/utxo`),
    fees: (cfg) => http(`${cfg.btcApi}/v1/fees/recommended`),
    async txs(cfg, address) {
      const list = await http(`${cfg.btcApi}/address/${address}/txs`);
      return list.map((tx) => {
        const inSum = tx.vin.filter((v) => v.prevout && v.prevout.scriptpubkey_address === address).reduce((s, v) => s + v.prevout.value, 0);
        const outSum = tx.vout.filter((v) => v.scriptpubkey_address === address).reduce((s, v) => s + v.value, 0);
        return { txid: tx.txid, delta: BigInt(outSum - inSum), confirmed: tx.status.confirmed, time: tx.status.block_time || null };
      });
    },
    broadcast: (cfg, hex) => http(`${cfg.btcApi}/tx`, { method: 'POST', body: hex }),
    async prepare(cfg, account, to, amountStr, feeRate, sendMax) {
      const script = btcScriptFromAddress(to, cfg);
      if (!script) throw new Error(cfg.network === 'mainnet' ? 'Neispravna Bitcoin adresa (bc1…, 1… ili 3…)' : 'Neispravna testnet BTC adresa (tb1…, m…, n… ili 2…)');
      const utxos = await Btc.utxos(cfg, account.address);
      if (!utxos.length) throw new Error('Nema sredstava na adresi');
      const amount = sendMax ? 0n : btcToSats(amountStr);
      if (!sendMax && amount < DUST) throw new Error('Iznos je ispod minimuma (546 sat)');
      const sel = selectCoins(utxos, amount, feeRate, sendMax);
      const outputs = [{ script, value: sel.send }];
      if (sel.change > 0n) outputs.push({ script: btcScriptFromAddress(account.address, cfg), value: sel.change });
      const tx = buildSignedBtcTx(account, sel.inputs, outputs);
      return { ...sel, tx };
    }
  };

  // ---------- Ethereum Sepolia ----------
  function provider(cfg) {
    return new ethers.JsonRpcProvider(cfg.ethRpc, cfg.ethChainId, { staticNetwork: ethers.Network.from(cfg.ethChainId) });
  }
  const Eth = {
    async checkChain(cfg) {
      const id = await provider(cfg).send('eth_chainId', []);
      if (BigInt(id) !== BigInt(cfg.ethChainId)) throw new Error(`RPC nije ${cfg.ethName} (očekivan chainId ${cfg.ethChainId}, dobiven ${BigInt(id)})`);
    },
    balance: (cfg, address) => provider(cfg).getBalance(address),
    tokenBalance: (cfg, token, address) => new ethers.Contract(token.address, ERC20_ABI, provider(cfg)).balanceOf(address),
    async tokenInfo(cfg, address) {
      const c = new ethers.Contract(address, ERC20_ABI, provider(cfg));
      const [symbol, decimals] = await Promise.all([c.symbol(), c.decimals()]);
      return { symbol: String(symbol).slice(0, 12), decimals: Number(decimals), address: ethers.getAddress(address) };
    },
    /** Priprema transakciju i procjenu naknade. token = null za ETH. */
    async prepare(cfg, wallet, token, to, amountStr, sendMax) {
      if (!ethers.isAddress(to)) throw new Error('Neispravna Ethereum adresa');
      to = ethers.getAddress(to);
      await Eth.checkChain(cfg);
      const p = provider(cfg);
      const signer = wallet.connect(p);
      const fee = await p.getFeeData();
      const maxFee = fee.maxFeePerGas || fee.gasPrice;
      let tx;
      if (!token) {
        const gas = 21000n;
        let value;
        if (sendMax) {
          const bal = await p.getBalance(wallet.address);
          value = bal - gas * maxFee;
          if (value <= 0n) throw new Error('Premalo ETH za naknadu');
        } else value = ethers.parseEther(clean(amountStr));
        tx = { to, value, gasLimit: gas };
        return { signer, tx, gasCost: gas * maxFee, amount: value, maxFee };
      }
      const c = new ethers.Contract(token.address, ERC20_ABI, signer);
      const amount = sendMax ? await c.balanceOf(wallet.address) : ethers.parseUnits(clean(amountStr), token.decimals);
      if (amount <= 0n) throw new Error('Iznos mora biti veći od nule');
      const data = c.interface.encodeFunctionData('transfer', [to, amount]);
      const gas = (await p.estimateGas({ from: wallet.address, to: token.address, data })) * 12n / 10n;
      tx = { to: token.address, data, gasLimit: gas };
      return { signer, tx, gasCost: gas * maxFee, amount, maxFee };
    },
    async send(prepared) {
      const sent = await prepared.signer.sendTransaction(prepared.tx);
      return sent.hash;
    }
  };
  function clean(s) {
    s = String(s).trim().replace(',', '.');
    if (!/^\d*(\.\d+)?$/.test(s) || s === '' || s === '.') throw new Error('Neispravan iznos');
    return s;
  }

  // ---------- URI-ji za zahtjeve za plaćanje ----------
  function paymentUri(asset, address, amount, token, cfg) {
    const chain = (cfg || NETWORKS.testnet).ethChainId;
    const a = amount && String(amount).trim().replace(',', '.');
    if (asset === 'BTC') return 'bitcoin:' + address + (a ? '?amount=' + a : '');
    if (asset === 'ETH') return `ethereum:${address}@${chain}` + (a ? '?value=' + ethers.parseEther(a).toString() : '');
    // EIP-681 za ERC-20
    return `ethereum:${token.address}@${chain}/transfer?address=${address}` + (a ? '&uint256=' + ethers.parseUnits(a, token.decimals).toString() : '');
  }

  const Core = {
    NETWORKS, DEFAULTS, BTC_PATH, ETH_PATH, btcPath,
    generateMnemonic, validateMnemonic, normalizePhrase, deriveAccounts,
    encryptPhrase, decryptPhrase,
    btcToSats, satsToBtc, isBtcAddress, btcScriptFromAddress, segwitEncode, segwitDecode,
    selectCoins, buildSignedBtcTx, vsizeEstimate, Btc, Eth, paymentUri
  };
  root.Core = Core;
  if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})(typeof window !== 'undefined' ? window : globalThis);
