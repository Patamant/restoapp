/* =====================================================================
   FINAV · Módulo Cierre de Caja — v2.0 (usa la sesión única de app.js)
   Requiere js/app.js (window.FINAV). Todos los cálculos se repiten en el
   servidor; aquí solo guían al usuario en tiempo real.
   ===================================================================== */
(function () {
  'use strict';
  window.FINAV_CAJA_VERSION = '2.0.0';

  // ------------------------------------------------------------------
  // Estructura del cuadre
  // ------------------------------------------------------------------
  const SYS = [
    { k: 's1', n: '1', label: 'Caja chica' },
    { k: 's2', n: '2', label: 'Valor tarjetas' },
    { k: 's3', n: '3', label: 'Valor transferencias' },
    { k: 's4', n: '4', label: 'Valor Rappi' },
    { k: 's9', n: '5', label: 'Pagos efectivo', hint: 'Ventas cobradas en efectivo' }
  ];
  const FIS = [
    { k: 'f5', n: '6', label: 'Ingreso caja chica', hint: 'Efectivo de caja chica' },
    { group: true, cards: true, n: '7', label: 'Valor tarjetas', sum: 'f6', hint: 'Suma 7.1 + 7.2 + 7.3 + 7.4', items: [
      { k: 'f61', c: 'n61', n: '7.1', label: 'Visa' },
      { k: 'f62', c: 'n62', n: '7.2', label: 'Mastercard' },
      { k: 'f63', c: 'n63', n: '7.3', label: 'American Express' },
      { k: 'f64', c: 'n64', n: '7.4', label: 'Otras' }
    ] },
    { group: true, n: '8', label: 'Valor transferencias', sum: 'f7', hint: 'Suma 8.1 + 8.2 + 8.3 + 8.4', items: [
      { k: 'f71', n: '8.1', label: 'Banco Pichincha' },
      { k: 'f72', n: '8.2', label: 'Banco Internacional' },
      { k: 'f73', n: '8.3', label: 'De Una App' },
      { k: 'f74', n: '8.4', label: 'Otros' }
    ] },
    { k: 'f8', n: '9', label: 'Valor Rappi' },
    { k: 'f10', n: '10', label: 'Valor de caja', hint: 'Efectivo en caja, sin caja chica' }
  ];
  const CONCEPTS = [
    { k: 'cc', label: 'Caja chica', s: 's1', f: 'f5', cash: true, ref: '1 vs 6' },
    { k: 'ef', label: 'Pagos en efectivo', s: 's9', f: 'f10', cash: true, ref: '5 vs 10' },
    { k: 'tj', label: 'Valor tarjetas', s: 's2', f: 'f6', obs: 'obsTarjetas', ref: '2 vs 7' },
    { k: 'tr', label: 'Valor transferencias', s: 's3', f: 'f7', obs: 'obsTransferencias', ref: '3 vs 8' },
    { k: 'rp', label: 'Valor Rappi', s: 's4', f: 'f8', obs: 'obsRappi', ref: '4 vs 9' }
  ];
  const KEYS = ['s1', 's2', 's3', 's4', 's9', 'f5', 'f61', 'f62', 'f63', 'f64', 'f71', 'f72', 'f73', 'f74', 'f8', 'f10'];
  const CARDS = FIS[1].items;                         // 7.1 – 7.4
  const COUNTS = CARDS.map((x) => x.c);               // n61 – n64

  let F;                 // helpers compartidos (window.FINAV)
  let $;
  let sess = null;       // sesión única de app.js (mismo objeto: { token, user, modulos })
  let idleT = null, idleLeft = 0, okT = null;
  let busy = false;
  // Detalle físico paso a paso: una sección visible a la vez
  let stepDone = FIS.map(() => false);
  const editing = new Set();

  // ------------------------------------------------------------------
  // Dinero (todo en centavos)
  // ------------------------------------------------------------------
  function cents(str) {
    const s = String(str == null ? '' : str).trim().replace(',', '.');
    if (!s) return 0;
    if (!/^\d{1,9}(\.\d{0,2})?$/.test(s)) return null;
    return Math.round(Number(s) * 100);
  }
  function money(c, signed) {
    const neg = c < 0; const a = Math.abs(Math.round(c));
    const ent = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const txt = '$' + ent + ',' + String(a % 100).padStart(2, '0');
    if (!signed) return (neg ? '-' : '') + txt;
    return (neg ? '−' : c > 0 ? '+' : '') + txt;
  }
  function inputText(c) { return c ? (c / 100).toFixed(2).replace('.', ',') : ''; }

  // ------------------------------------------------------------------
  // Construcción del formulario
  // ------------------------------------------------------------------
  function field(f, sub) {
    return `<label class="cj-money${sub ? ' cj-money--sub' : ''}">
      <span class="cj-num">${f.n}</span>
      <span class="cj-money__lbl">${f.label}${f.hint ? `<small>${f.hint}</small>` : ''}</span>
      <span class="cj-money__ctl"><i>$</i><input data-k="${f.k}" id="cj_${f.k}" type="text" inputmode="decimal" autocomplete="off" placeholder="0,00" aria-label="${f.n}. ${f.label}"></span>
    </label>`;
  }
  function cardField(x) {
    return `<div class="cj-card">
      <span class="cj-num">${x.n}</span>
      <span class="cj-money__lbl">${x.label}</span>
      <label class="cj-money__ctl cj-card__amt"><i>$</i><input data-k="${x.k}" id="cj_${x.k}" type="text" inputmode="decimal" autocomplete="off" placeholder="0,00" aria-label="${x.n} ${x.label}: monto"></label>
      <label class="cj-money__ctl cj-card__cnt"><i>#</i><input data-k="${x.c}" id="cj_${x.c}" type="text" inputmode="numeric" autocomplete="off" placeholder="0" maxlength="5" aria-label="${x.n} ${x.label}: número de vouchers"></label>
    </div>`;
  }
  function build() {
    $('cjSys').innerHTML = SYS.map((f) => field(f)).join('');
    const body = (f) => f.group
      ? `<div class="cj-group${f.cards ? ' cj-group--cards' : ''}">
          <div class="cj-group__h"><span class="cj-num">${f.n}</span><span class="cj-money__lbl">${f.label}<small>${f.hint}</small></span><strong id="cj_${f.sum}">$0,00</strong></div>
          ${f.cards ? `<div class="cj-card cj-card--head" aria-hidden="true"><span></span><span></span><span>Monto</span><span># Vouchers</span></div>` : ''}
          ${f.items.map((x) => f.cards ? cardField(x) : field(x, true)).join('')}
          ${f.cards ? `<div class="cj-vouchers"><span>Total vouchers</span><strong id="cj_vouchers">0</strong></div>` : ''}
        </div>`
      : field(f);
    $('cjFis').innerHTML = `<div class="cj-prog" aria-live="polite"><span id="cjProgTxt">Sección 1 de ${FIS.length}</span><i><b id="cjProgBar"></b></i></div>` +
      FIS.map((f, i) => `
      <div class="cj-step" id="cjStep_${i}" data-step="${i}">
        <div class="cj-step__sum" id="cjStepSum_${i}" hidden>
          <span class="cj-num">${f.n}</span>
          <span class="cj-money__lbl">${f.label}<small id="cjStepNote_${i}"></small></span>
          <strong id="cjStepVal_${i}">$0,00</strong>
          <button type="button" class="cj-edit" data-edit="${i}" aria-label="Editar ${f.n}. ${f.label}">
            <svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>Editar
          </button>
        </div>
        <div class="cj-step__body" id="cjStepBody_${i}">
          ${body(f)}
          <div class="msg msg--err msg--inline" id="cjStepErr_${i}" role="alert" hidden></div>
          <div class="cj-step__act">
            <span class="cj-step__hint">${f.group ? 'Deje en blanco lo que no tuvo movimiento.' : 'Si no hubo movimiento, deje en blanco o escriba 0.'}</span>
            <button type="button" class="btn btn--primary cj-next" data-next="${i}" id="cjNext_${i}">Continuar</button>
          </div>
        </div>
      </div>`).join('');
    $('cjTable').innerHTML = `
      <div class="cj-tr cj-tr--h" role="row">
        <span role="columnheader">Concepto</span><span role="columnheader">Sistema</span><span role="columnheader">Físico</span>
        <span role="columnheader">Diferencia</span><span role="columnheader">Estado</span>
      </div>` + CONCEPTS.map((c) => `
      <div class="cj-tr" role="row" id="cjRow_${c.k}">
        <span class="cj-td cj-td--name" role="cell"><b>${c.label}</b><small>${c.ref}</small></span>
        <span class="cj-td" role="cell" data-l="Sistema" id="cjS_${c.k}">$0,00</span>
        <span class="cj-td" role="cell" data-l="Físico" id="cjF_${c.k}">$0,00</span>
        <span class="cj-td cj-td--dif" role="cell" data-l="Diferencia" id="cjD_${c.k}">$0,00</span>
        <span class="cj-td cj-td--st" role="cell"><span class="pill" id="cjE_${c.k}">—</span></span>
        ${c.obs ? `<label class="cj-obs" id="cjObsWrap_${c.k}" hidden>
            <span>Observación <b>(obligatoria, mínimo 5 caracteres)</b> <em class="cj-count" id="cjObsCount_${c.k}">0/5</em></span>
            <textarea id="cjObs_${c.k}" rows="2" maxlength="500" placeholder="Explique por qué ${c.label.toLowerCase()} no cuadra"></textarea>
          </label>` : ''}
      </div>`).join('');
  }

  // ------------------------------------------------------------------
  // Cálculo en vivo
  // ------------------------------------------------------------------
  function read() {
    const v = {}; let invalid = [];
    KEYS.forEach((k) => {
      const el = $('cj_' + k); const c = cents(el.value);
      (el.closest('.cj-money') || el.closest('.cj-money__ctl')).classList.toggle('is-bad', c === null);
      if (c === null) invalid.push(k);
      v[k] = c || 0;
    });
    v.cardIssues = [];
    COUNTS.forEach((k, i) => {
      const el = $('cj_' + k); const t = el.value.trim();
      const n = t === '' ? 0 : (/^\d{1,5}$/.test(t) ? Number(t) : null);
      if (n === null) invalid.push(k);
      v[k] = n || 0;
      const card = CARDS[i];
      const issue = n === null ? null : (v[card.k] > 0 && v[k] === 0 ? 'cnt' : v[card.k] === 0 && v[k] > 0 ? 'amt' : null);
      el.closest('.cj-card').classList.toggle('is-bad', n === null || !!issue);
      if (issue === 'cnt') v.cardIssues.push('Número de vouchers de ' + card.label);
      if (issue === 'amt') v.cardIssues.push('Monto de ' + card.label + ' (tiene vouchers sin monto)');
    });
    v.f6 = v.f61 + v.f62 + v.f63 + v.f64;
    v.vouchers = v.n61 + v.n62 + v.n63 + v.n64;
    v.f7 = v.f71 + v.f72 + v.f73 + v.f74;
    v.totS = v.s1 + v.s2 + v.s3 + v.s4 + v.s9;
    v.totF = v.f5 + v.f6 + v.f7 + v.f8 + v.f10;
    v.difTot = v.totF - v.totS;
    v.invalid = invalid;
    return v;
  }

  // ---- Pasos del detalle físico ----
  function stepValue(i, v) {
    const f = FIS[i];
    if (f.cards) return { val: v.f6, note: v.vouchers + (v.vouchers === 1 ? ' voucher' : ' vouchers') };
    if (f.group) return { val: v[f.sum], note: f.items.filter((x) => v[x.k] > 0).map((x) => x.label).join(' · ') || 'Sin movimientos' };
    return { val: v[f.k], note: v[f.k] ? '' : 'Sin movimiento' };
  }
  function stepKeys(i) {
    const f = FIS[i];
    return f.group ? f.items.flatMap((x) => (x.c ? [x.k, x.c] : [x.k])) : [f.k];
  }
  function activeStep() { const i = stepDone.indexOf(false); return i < 0 ? FIS.length : i; }
  function renderSteps(v) {
    const act = activeStep();
    FIS.forEach((f, i) => {
      const done = stepDone[i];
      const open = !done ? i === act : editing.has(i);
      const step = $('cjStep_' + i);
      const wasHidden = step.hidden;
      step.hidden = !done && i > act;
      if (wasHidden && !step.hidden) F.restartAnim(step);
      step.classList.toggle('is-active', open);
      step.classList.toggle('is-done', done && !open);
      $('cjStepSum_' + i).hidden = !(done && !open);
      $('cjStepBody_' + i).hidden = !open;
      const sv = stepValue(i, v);
      $('cjStepVal_' + i).textContent = money(sv.val);
      $('cjStepNote_' + i).textContent = sv.note;
      $('cjNext_' + i).textContent = done ? 'Listo' : (i === FIS.length - 1 ? 'Finalizar detalle · ' : 'Continuar con ') + money(sv.val);
    });
    const n = stepDone.filter(Boolean).length;
    $('cjProgTxt').textContent = n === FIS.length ? 'Detalle físico completo' : `Sección ${act + 1} de ${FIS.length}`;
    $('cjProgBar').style.width = (n / FIS.length) * 100 + '%';
    $('cjProgTxt').parentElement.classList.toggle('is-done', n === FIS.length);
  }
  function stepError(i, v) {
    const bad = stepKeys(i).filter((k) => v.invalid.includes(k));
    if (bad.length) return 'Corrija los valores marcados en rojo antes de continuar.';
    if (FIS[i].cards && v.cardIssues.length) return v.cardIssues.join(' · ') + '.';
    return '';
  }
  function onStepClick(e) {
    const ed = e.target.closest('[data-edit]');
    const nx = e.target.closest('[data-next]');
    if (!ed && !nx) return;
    bump();
    if (ed) {
      const i = Number(ed.dataset.edit);
      editing.add(i);
      recalc();
      const first = $('cjStepBody_' + i).querySelector('input');
      if (first) first.focus({ preventScroll: true });
      $('cjStep_' + i).scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const i = Number(nx.dataset.next);
    const v = read();
    const err = stepError(i, v);
    if (err) {
      F.showMsg('cjStepErr_' + i, err);
      F.shake($('cjStep_' + i));
      return;
    }
    $('cjStepErr_' + i).hidden = true;
    F.$$('input', $('cjStepBody_' + i)).forEach((el) => formatOnBlur({ target: el }));
    stepDone[i] = true;
    editing.delete(i);
    recalc();
    const next = activeStep();
    const target = next < FIS.length && !editing.size ? $('cjStep_' + next) : (next >= FIS.length ? $('cjTable') : null);
    if (target) {
      setTimeout(() => {
        target.scrollIntoView({ behavior: 'smooth', block: next < FIS.length ? 'center' : 'start' });
        const first = next < FIS.length ? $('cjStepBody_' + next).querySelector('input') : null;
        if (first) first.focus({ preventScroll: true });
      }, 60);
    }
  }
  function resetSteps() { stepDone = FIS.map(() => false); editing.clear(); F.$$('.cj-step .msg').forEach((m) => (m.hidden = true)); }

  function setPill(el, txt, kind) { el.textContent = txt; el.className = 'pill' + (kind ? ' pill--' + kind : ''); }

  function recalc() {
    const v = read();
    $('cj_f7').textContent = money(v.f7);
    $('cj_f6').textContent = money(v.f6);
    $('cj_vouchers').textContent = v.vouchers;
    renderSteps(v);
    $('cjTotS').textContent = $('cjSumS').textContent = money(v.totS);
    $('cjTotF').textContent = $('cjSumF').textContent = money(v.totF);
    const pend = [];
    const checks = [];   // [texto, cumplido]
    const filled = v.totS + v.totF > 0 && !v.invalid.length;
    checks.push([v.invalid.length ? 'Corrija los valores marcados en rojo' : 'Valores del sistema y del conteo físico ingresados', filled]);
    const nDone = stepDone.filter(Boolean).length;
    if (nDone === FIS.length) {
      checks.push(['Detalle físico confirmado (' + nDone + ' de ' + FIS.length + ' secciones)', true]);
    } else {
      // Pendiente con acción concreta: qué sección falta y qué botón pulsar
      const i = editing.size ? Math.min(...editing) : activeStep();
      const f = FIS[i];
      const btn = stepDone[i] ? 'Listo' : (i === FIS.length - 1 ? 'Finalizar detalle' : 'Continuar');
      checks.push(['Confirme la sección ' + f.n + ' · ' + f.label + ' (pulse «' + btn + '») — ' + nDone + ' de ' + FIS.length + ' secciones confirmadas', false, i]);
    }
    if (nDone < FIS.length) pend.push('Detalle físico');
    if (v.cardIssues.length) {
      checks.push(['Tarjetas: ' + v.cardIssues.join(' · '), false]);
      pend.push('Detalle de tarjetas');
    } else if (v.f6 > 0) {
      checks.push(['Detalle de tarjetas: ' + money(v.f6) + ' en ' + v.vouchers + (v.vouchers === 1 ? ' voucher' : ' vouchers'), true]);
    }

    CONCEPTS.forEach((c) => {
      const d = v[c.f] - v[c.s];
      $('cjS_' + c.k).textContent = money(v[c.s]);
      $('cjF_' + c.k).textContent = money(v[c.f]);
      const dEl = $('cjD_' + c.k);
      dEl.textContent = money(d, true);
      dEl.className = 'cj-td cj-td--dif' + (d > 0 ? ' is-pos' : d < 0 ? ' is-neg' : '');
      const pill = $('cjE_' + c.k);
      if (c.cash) {
        if (d === 0) setPill(pill, 'Cuadrado', 'ok');
        else if (d > 0) setPill(pill, 'Sobrante de ' + money(d), 'warn');
        else setPill(pill, 'Faltante de ' + money(-d), 'err');
      } else {
        const wrap = $('cjObsWrap_' + c.k);
        const wasHidden = wrap.hidden;
        wrap.hidden = d === 0;
        if (d === 0) setPill(pill, 'Valor cuadrado', 'ok');
        else {
          setPill(pill, 'Requiere observación', 'warn');
          if (wasHidden) F.restartAnim(wrap);
          const len = $('cjObs_' + c.k).value.trim().length;
          const ok = len >= 5;
          wrap.classList.toggle('is-done', ok);
          $('cjObsCount_' + c.k).textContent = ok ? '✓' : len + '/5';
          $('cjObsCount_' + c.k).classList.toggle('is-ok', ok);
          checks.push(['Observación de ' + c.label.toLowerCase() + ' (no cuadra por ' + money(Math.abs(d)) + ')' + (ok ? '' : ' · ' + (len ? 'faltan ' + (5 - len) + ' caracteres' : 'mínimo 5 caracteres')), ok]);
          if (!ok) pend.push('Observación de ' + c.label.toLowerCase());
        }
      }
    });

    // Resumen y regularización
    const box = $('cjSumDBox');
    $('cjSumD').textContent = money(v.difTot, true);
    box.className = 'cj-stat' + (v.difTot > 0 ? ' is-pos' : v.difTot < 0 ? ' is-neg' : ' is-zero');
    const needReg = v.difTot !== 0;
    const regWasHidden = $('cjReg').hidden;
    $('cjReg').hidden = !needReg;
    $('cjOkMsg').hidden = needReg || v.totS + v.totF === 0;
    if (needReg) {
      if (regWasHidden) F.restartAnim($('cjReg'));
      const abs = Math.abs(v.difTot), sob = v.difTot > 0;
      setPill($('cjRegPill'), (sob ? 'Sobrante de ' : 'Faltante de ') + money(abs), sob ? 'warn' : 'err');
      $('cjRegTxt').textContent = sob
        ? `El físico supera al sistema en ${money(abs)}. Registre el sobrante y justifique su origen.`
        : `Al físico le faltan ${money(abs)} frente al sistema. Registre el faltante y justifique el motivo.`;
      // El valor a regularizar lo determina el sistema: siempre la diferencia exacta
      $('cjRegVal').textContent = money(abs);
      setPill($('cjRegTipo'), sob ? 'Sobrante' : 'Faltante', sob ? 'warn' : 'err');
      const adj = v.totF + (sob ? -abs : abs);
      $('cjEq').className = 'cj-eq is-ok';
      $('cjEq').innerHTML = `<em>Total físico ${money(v.totF)} ${sob ? '−' : '+'} ${sob ? 'sobrante' : 'faltante'} ${money(abs)} = <b>${money(adj)}</b></em>
        <span>✓ Cuadra con el Total sistema</span>`;
      const jl = $('cjJust').value.trim().length;
      const justOk = jl >= 10;
      $('cjJustCount').textContent = justOk ? '✓' : jl + '/10';
      $('cjJustCount').classList.toggle('is-ok', justOk);
      checks.push(['Justificación de la regularización' + (justOk ? '' : ' · ' + (jl ? 'faltan ' + (10 - jl) + ' caracteres' : 'mínimo 10 caracteres')), justOk]);
      checks.push(['Total físico ' + (sob ? '−' : '+') + ' regularización (' + money(abs) + ') = Total sistema', filled]);
      if (!justOk) pend.push('Justificación');
    } else {
      checks.push(['Total sistema = Total físico', filled]);
    }

    if (v.invalid.length) pend.unshift('Corrija los valores marcados en rojo');
    if (v.totS + v.totF === 0) pend.unshift('Ingrese los valores del sistema y del conteo físico');

    const ready = pend.length === 0 && checks.every((c) => c[1]);
    const wasReady = !$('cjSave').disabled;
    $('cjSave').disabled = !ready || busy;
    $('cjSave').classList.toggle('is-ready', ready);
    if (ready && !wasReady) F.restartAnim($('cjSave'));
    $('cjCheck').innerHTML = checks.map(([t, ok, go]) => `<li class="${ok ? 'is-ok' : ''}"><i aria-hidden="true"></i><span>${F.esc(t)}${go !== undefined
      ? ` <button type="button" class="cj-goto" data-goto="${go}">Ir a la sección <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>` : ''}</span><em class="sr">${ok ? 'cumplido' : 'pendiente'}</em></li>`).join('');
    const faltan = checks.filter((c) => !c[1]).length;
    $('cjFinal').classList.toggle('is-ready', ready);
    $('cjBarMsg').className = 'cj-final__msg' + (ready ? ' is-ok' : '');
    $('cjBarMsg').innerHTML = ready
      ? `<b>Cuadre completo.</b> ${v.difTot === 0 ? 'La caja está cuadrada.' : 'La diferencia está regularizada.'} Ya puede guardar.`
      : `<b>${faltan} ${faltan === 1 ? 'punto pendiente' : 'puntos pendientes'}.</b> El botón se activará al completarlos.`;
    return { v, ready };
  }

  function sanitize(e) {
    const el = e.target;
    if (el.matches('input[inputmode="numeric"]')) {
      const t = el.value.replace(/\D/g, '').slice(0, 5);
      if (t !== el.value) el.value = t;
      return;
    }
    if (!el.matches('input[inputmode="decimal"]')) return;
    let t = el.value.replace(/[^\d.,]/g, '');
    const i = t.search(/[.,]/);
    if (i >= 0) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/[.,]/g, '').slice(0, 2);
    if (t !== el.value) el.value = t;
  }
  function formatOnBlur(e) {
    const el = e.target;
    if (!el.matches('input[inputmode="decimal"]')) return;
    const c = cents(el.value);
    if (c !== null && el.value !== '') el.value = inputText(c) || '0,00';
  }

  // ------------------------------------------------------------------
  // Vistas
  // ------------------------------------------------------------------
  function resetForm() {
    $('cjForm').reset();
    resetSteps();
    $('cjSaveError').hidden = true;
    F.$$('.cj-money').forEach((x) => x.classList.remove('is-bad'));
  }

  /** Abre el módulo con la sesión única. Si es la misma sesión, conserva lo ya digitado. */
  function open(opts) {
    if (!F) return;
    const s = F.getSession();
    if (!s) return;
    $('cjHome').hidden = !(opts && opts.multi);
    if (sess !== s) {
      sess = s;
      resetForm();
      const u = sess.user || {};
      $('cjAvatar').textContent = F.initials(u.nombre);
      $('cjName').textContent = u.nombre || u.usuario;
      $('cjMeta').textContent = [u.cargo, u.area].filter(Boolean).join(' · ') || '@' + u.usuario;
      $('cjLast').textContent = 'Consultando el último cierre…';
      recalc();
      F.restartAnim($('cjForm'));
      F.api({ action: 'cajaInicio', token: s.token }).then((r) => {
        if (sess !== s) return;
        if (r && r.ok) {
          const lc = r.ultimoCierre;
          $('cjLast').textContent = lc ? `Último cierre: ${lc.fecha} ${String(lc.hora).slice(0, 5)} · ${lc.nombre}` : 'Primer cierre registrado';
        } else if (r && r.expired) {
          F.logout('Su sesión expiró. Vuelva a ingresar.');
        } else if (r && r.error && /acceso/i.test(r.error)) {
          F.toast(r.error); F.goHome();
        } else {
          $('cjLast').textContent = '';
        }
      });
      setTimeout(() => { const el = $('cj_s1'); if (el && !$('mod-caja').hidden) el.focus({ preventScroll: true }); }, 250);
    }
    tick();
    startIdle();
  }

  function payload() {
    const d = {};
    KEYS.concat(COUNTS).forEach((k) => { d[k] = $('cj_' + k).value.trim(); });
    CONCEPTS.forEach((c) => { if (c.obs) d[c.obs] = $('cjObs_' + c.k).value.trim(); });
    const v = read();
    d.valorRegularizar = v.difTot ? (Math.abs(v.difTot) / 100).toFixed(2) : '';
    d.justificacion = $('cjJust').value.trim();
    return d;
  }

  function onSubmit(e) {
    e.preventDefault();
    const { v, ready } = recalc();
    if (!ready) return;
    bump();
    const rows = [
      ['Usuario', F.esc(sess.user.nombre)],
      ['Total sistema', money(v.totS)],
      ['Total físico', money(v.totF)],
      ['Tarjetas (7)', money(v.f6) + ' · ' + v.vouchers + (v.vouchers === 1 ? ' voucher' : ' vouchers')],
      ['Diferencia', money(v.difTot, true)],
      ['Resultado', v.difTot === 0 ? 'Caja cuadrada' : (v.difTot > 0 ? 'Sobrante' : 'Faltante') + ' regularizado de ' + money(Math.abs(v.difTot))]
    ];
    $('cjCfData').innerHTML = rows.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
    F.openModal('cjConfirm', 'cjCfYes');
  }

  async function save(btnId) {
    if (busy) return;
    busy = true;
    F.setLoading(btnId, true);
    stopIdle();
    let r;
    try { r = await F.api({ action: 'guardarCierre', token: sess.token, datos: payload() }); }
    catch (err) { r = { ok: false, error: 'Error inesperado: ' + err.message }; }
    busy = false;
    F.setLoading(btnId, false);
    return r;
  }

  async function onConfirm() {
    const r = await save('cjCfYes');
    F.closeModal('cjConfirm');
    handleResult(r);
  }

  function handleResult(r) {
    if (r && r.ok) return success(r);
    startIdle();
    if (r && r.expired) {
      $('cjRePass').value = '';
      $('cjReError').hidden = true;
      F.openModal('cjRelogin', 'cjRePass');
      return;
    }
    F.showMsg('cjSaveError', (r && r.error) || 'No fue posible guardar el cierre.');
    recalc();
  }

  async function onRelogin() {
    const password = $('cjRePass').value;
    if (!password) return F.showMsg('cjReError', 'Ingrese su contraseña.');
    F.setLoading('cjReYes', true);
    let r = await F.api({ action: 'login', usuario: sess.user.usuario, password });
    F.setLoading('cjReYes', false);
    if (!r.ok) { F.shake($('cjRelogin').firstElementChild); return F.showMsg('cjReError', r.error || 'No fue posible validar la contraseña.'); }
    F.setToken(r.token);              // actualiza la sesión única (sess es el mismo objeto)
    r = await save('cjReYes');
    F.closeModal('cjRelogin');
    handleResult(r);
  }

  function success(r) {
    stopIdle();
    $('cjOkHora').textContent = r.hora;
    $('cjOkFecha').textContent = r.fecha;
    $('cjOkWho').textContent = r.nombre;
    const cuadrado = r.estado === 'CUADRADO';
    $('cjOkNote').className = 'ok__note ' + (cuadrado ? 'ok__note--cheer' : 'ok__note--task');
    $('cjOkNote').innerHTML = (cuadrado
      ? '<svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg><span>Caja cuadrada</span>'
      : '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg><span>' + F.esc(r.estado.charAt(0) + r.estado.slice(1).toLowerCase()) + '</span>');
    F.openModal('cjOk', 'cjOkAccept');
    const total = (F.cfg.SEGUNDOS_AUTOCIERRE_MENSAJE || 30);
    const bar = $('cjOkBar');
    bar.style.transition = 'none'; bar.style.transform = 'scaleX(1)'; void bar.offsetWidth;
    bar.style.transition = `transform ${total}s linear`; bar.style.transform = 'scaleX(0)';
    let left = total;
    const upd = () => ($('cjOkAuto').textContent = `Se cerrará automáticamente en ${left} s`);
    upd();
    clearInterval(okT);
    okT = setInterval(() => { left--; upd(); if (left <= 0) acceptOk(); }, 1000);
  }
  function acceptOk() {
    clearInterval(okT);
    F.closeModal('cjOk');
    F.logout();                       // el cierre guardado termina la sesión
  }

  function exit(msg) { F.logout(msg); }

  // ------------------------------------------------------------------
  // Inactividad (sesión compartida en el local)
  // ------------------------------------------------------------------
  function idleTotal() { return F.cfg.SEGUNDOS_INACTIVIDAD_CAJA || 600; }
  function startIdle() {
    stopIdle();
    idleLeft = idleTotal();
    idleT = setInterval(() => {
      idleLeft--;
      if (idleLeft === 60) F.toast('El cierre se cancelará en 1 minuto por inactividad');
      if (idleLeft <= 0) exit('Cierre cancelado por inactividad');
    }, 1000);
  }
  function stopIdle() { clearInterval(idleT); idleT = null; }
  function bump() { if (idleT) idleLeft = idleTotal(); }

  // ------------------------------------------------------------------
  // Reloj del encabezado
  // ------------------------------------------------------------------
  const fDate = new Intl.DateTimeFormat('es-EC', { timeZone: 'America/Guayaquil', day: '2-digit', month: '2-digit', year: 'numeric' });
  const fLong = new Intl.DateTimeFormat('es-EC', { timeZone: 'America/Guayaquil', weekday: 'long', day: 'numeric', month: 'long' });
  function tick() {
    if ($('mod-caja').hidden) return;
    const n = F.now();
    const h = F.fTime.format(n);
    $('cjNow').textContent = h;
    $('cjDate').textContent = fLong.format(n);
    $('cjStamp').textContent = fDate.format(n) + ' ' + h;
  }

  // ------------------------------------------------------------------
  // Modo demostración: replica las reglas del servidor
  // ------------------------------------------------------------------
  const demoTokens = {};
  let demoLast = null;
  function mock(p, USERS, appTokens) {
    const tok = appTokens || demoTokens;
    const puede = (u) => !!(USERS[u] && (!USERS[u].mods || USERS[u].mods.includes('CAJA')));
    if (p.action === 'cajaLogout') { delete tok[p.token]; return { ok: true }; }
    if (p.action === 'cajaInicio') {
      const usuario = tok[p.token];
      if (!usuario) return { ok: false, expired: true, error: 'Su sesión expiró.' };
      if (!puede(usuario)) return { ok: false, error: 'Su usuario no tiene acceso a Cierre de Caja.' };
      return { ok: true, ultimoCierre: demoLast };
    }
    if (p.action === 'cajaLogin') {
      const u = USERS[p.usuario];
      if (!u || u.pass !== p.password) return { ok: false, error: 'Usuario o contraseña incorrectos.' };
      const token = 'c' + Math.random().toString(36).slice(2);
      demoTokens[token] = p.usuario;
      return { ok: true, token, user: { usuario: p.usuario, nombre: u.nombre, cargo: u.cargo, area: u.area, rol: u.rol }, ultimoCierre: demoLast };
    }
    if (p.action === 'guardarCierre') {
      const usuario = tok[p.token];
      if (!usuario) return { ok: false, expired: true, error: 'Su sesión expiró.' };
      if (!puede(usuario)) return { ok: false, error: 'Su usuario no tiene acceso a Cierre de Caja.' };
      const d = p.datos || {}; const v = {};
      for (const k of KEYS) { const c = cents(d[k]); if (c === null) return { ok: false, error: 'Valor inválido en ' + k }; v[k] = c; }
      v.f6 = v.f61 + v.f62 + v.f63 + v.f64;
      const f7 = v.f71 + v.f72 + v.f73 + v.f74;
      const totS = v.s1 + v.s2 + v.s3 + v.s4 + v.s9, totF = v.f5 + v.f6 + f7 + v.f8 + v.f10, dif = totF - totS;
      if ((v.f6 - v.s2) && String(d.obsTarjetas || '').length < 5) return { ok: false, error: 'Tarjetas no cuadra: ingrese la observación.' };
      if ((f7 - v.s3) && String(d.obsTransferencias || '').length < 5) return { ok: false, error: 'Transferencias no cuadra: ingrese la observación.' };
      if ((v.f8 - v.s4) && String(d.obsRappi || '').length < 5) return { ok: false, error: 'Rappi no cuadra: ingrese la observación.' };
      if (dif && String(d.justificacion || '').length < 10) return { ok: false, error: 'Regularización incompleta.' };
      const n = new Date();
      const hora = F.fTime.format(n), fecha = fDate.format(n);
      const estado = dif === 0 ? 'CUADRADO' : 'REGULARIZADO · ' + (dif > 0 ? 'SOBRANTE' : 'FALTANTE') + ' DE ' + money(Math.abs(dif));
      delete tok[p.token];
      demoLast = { fecha, hora, nombre: USERS[usuario].nombre, estado };
      return { ok: true, id: 'CC-DEMO', nombre: USERS[usuario].nombre, estado, fecha, hora, totalSistema: totS / 100, totalFisico: totF / 100, diferencia: dif / 100 };
    }
    return null;
  }

  // ------------------------------------------------------------------
  // API pública para app.js
  // ------------------------------------------------------------------
  window.FINAV_CAJA = {
    open,
    leave() { stopIdle(); },                 // ir a Inicio u otro módulo: se conserva lo digitado
    reset() {                                // al cerrar la sesión
      if (!F) return;                        // aún no inicializado (carga de la página)
      stopIdle(); clearInterval(okT);
      ['cjConfirm', 'cjRelogin', 'cjOk'].forEach((id) => { if (!$(id).hidden) F.closeModal(id); });
      sess = null;
      resetForm();
    }
  };
  window.FINAV_MOCK_EXT = mock;

  function init() {
    F = window.FINAV;
    if (!F) return;
    $ = F.$;
    build();
    setInterval(tick, 1000);


    const form = $('cjForm');
    form.addEventListener('input', (e) => { sanitize(e); $('cjSaveError').hidden = true; bump(); recalc(); });
    form.addEventListener('focusout', (e) => { formatOnBlur(e); recalc(); });
    form.addEventListener('submit', onSubmit);
    form.addEventListener('keydown', (e) => {
      // Enter pasa al siguiente campo en lugar de enviar
      if (e.key === 'Enter' && e.target.matches('input')) {
        e.preventDefault();
        const body = e.target.closest('.cj-step__body');
        if (body) {
          const ins = F.$$('input', body);
          if (ins.indexOf(e.target) === ins.length - 1) { body.querySelector('.cj-next').click(); return; }
        }
        const all = F.$$('input, textarea', form).filter((x) => !x.closest('[hidden]'));
        const i = all.indexOf(e.target);
        if (all[i + 1]) all[i + 1].focus();
      }
    });
    $('cjExit').addEventListener('click', () => exit());
    $('cjHome').addEventListener('click', () => F.goHome());
    $('cjFis').addEventListener('click', onStepClick);
    $('cjCheck').addEventListener('click', (e) => {
      const b = e.target.closest('[data-goto]');
      if (!b) return;
      bump();
      const i = Number(b.dataset.goto);
      const step = $('cjStep_' + i);
      step.scrollIntoView({ behavior: 'smooth', block: 'center' });
      step.classList.remove('is-flash'); void step.offsetWidth; step.classList.add('is-flash');
      // Foco en el botón de confirmar: basta con pulsar Enter
      setTimeout(() => $('cjNext_' + i).focus({ preventScroll: true }), 350);
    });

    $('cjCfNo').addEventListener('click', () => F.closeModal('cjConfirm'));
    $('cjCfYes').addEventListener('click', onConfirm);
    $('cjReNo').addEventListener('click', () => F.closeModal('cjRelogin'));
    $('cjReYes').addEventListener('click', onRelogin);
    $('cjRePass').addEventListener('keydown', (e) => { if (e.key === 'Enter') onRelogin(); });
    $('cjOkAccept').addEventListener('click', acceptOk);

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('cjOk').hidden) acceptOk();
      else if (!$('cjConfirm').hidden && !busy) F.closeModal('cjConfirm');
      else if (!$('cjRelogin').hidden && !busy) F.closeModal('cjRelogin');
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
