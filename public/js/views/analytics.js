import { apiFetch, downloadAuthenticatedFile } from '../api.js';
import { showToast } from '../dom.js';

let activeDays = 7;

function buildHorizontalBars(rows, maxVal, toneClass = '') {
  const wrap = document.createElement('div');
  wrap.className = 'stack-xs';
  for (const r of rows) {
    const line = document.createElement('div');
    line.className = 'hbar-row';
    const lbl = document.createElement('span');
    lbl.textContent = r.label;
    const track = document.createElement('div');
    track.className = 'hbar-track';
    const fill = document.createElement('div');
    const customTone = r.tone || toneClass;
    fill.className = `hbar-fill ${customTone}`;
    fill.style.width = `${r.count === 0 ? 0 : Math.max(8, Math.round((r.count / Math.max(1, maxVal)) * 100))}%`;
    track.appendChild(fill);
    const val = document.createElement('strong');
    val.textContent = String(r.count);
    line.append(lbl, track, val);
    wrap.appendChild(line);
  }
  return wrap;
}

export async function renderAnalyticsDashboard(container, publicConfig, callbacks) {
  container.replaceChildren();
  const tz = publicConfig?.clinicTimezone || 'Asia/Kolkata';

  // Header row with 7d / 30d / Export CSV
  const header = document.createElement('header');
  header.className = 'greeting-row';
  const hLeft = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'greeting-title';
  h1.textContent = 'Insights';
  const sub = document.createElement('p');
  sub.className = 'greeting-sub';
  sub.textContent = `PulseCare Clinical Platform · ${tz}`;
  hLeft.append(h1, sub);

  const rangeGroup = document.createElement('div');
  rangeGroup.className = 'range-btn-group';
  const btn7 = document.createElement('button');
  btn7.type = 'button';
  btn7.className = `range-btn ${activeDays === 7 ? 'active' : ''}`;
  btn7.textContent = '7 days';
  const btn30 = document.createElement('button');
  btn30.type = 'button';
  btn30.className = `range-btn ${activeDays === 30 ? 'active' : ''}`;
  btn30.textContent = '30 days';
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'range-btn';
  exportBtn.textContent = 'Export CSV';

  btn7.addEventListener('click', () => {
    activeDays = 7;
    renderAnalyticsDashboard(container, publicConfig, callbacks);
  });
  btn30.addEventListener('click', () => {
    activeDays = 30;
    renderAnalyticsDashboard(container, publicConfig, callbacks);
  });
  exportBtn.addEventListener('click', () =>
    downloadAuthenticatedFile(
      `/analytics/summary?days=${activeDays}&format=csv`,
      `pulsecare-insights-${activeDays}d.csv`
    ).catch((e) => showToast(e.message, 'error'))
  );

  rangeGroup.append(btn7, btn30, exportBtn);
  header.append(hLeft, rangeGroup);
  container.appendChild(header);

  const body = document.createElement('div');
  body.className = 'stack-md';
  const loading = document.createElement('p');
  loading.className = 'muted';
  loading.textContent = 'Loading live analytics...';
  body.appendChild(loading);
  container.appendChild(body);

  try {
    const data = await apiFetch(`/analytics/summary?days=${activeDays}`);
    body.replaceChildren();

    // 4 KPI Cards
    const kpiRow = document.createElement('div');
    kpiRow.className = 'insights-kpi-row';
    [
      ['Total appointments', data.totals.total, 'All statuses'],
      [
        'Completion rate',
        `${data.totals.completionRate}%`,
        `${data.totals.completed} of ${data.totals.total}`,
      ],
      [
        'Cancellation rate',
        `${data.totals.cancellationRate}%`,
        `${data.totals.cancelled} of ${data.totals.total}`,
      ],
      ['Avg slot length', `${data.totals.avgSlotMinutes} min`, 'Per appointment'],
    ].forEach(([lbl, val, note]) => {
      const c = document.createElement('div');
      c.className = 'insights-kpi';
      const l = document.createElement('span');
      l.className = 'insights-kpi-label';
      l.textContent = lbl;
      const v = document.createElement('strong');
      v.className = 'insights-kpi-val';
      v.textContent = String(val);
      const n = document.createElement('span');
      n.className = 'insights-kpi-sub';
      n.textContent = note;
      c.append(l, v, n);
      kpiRow.appendChild(c);
    });
    body.appendChild(kpiRow);

    // Main asymmetric grid
    const grid = document.createElement('div');
    grid.className = 'insights-grid';

    // LEFT COLUMN
    const leftCol = document.createElement('div');
    leftCol.className = 'stack-md';

    // Volume bar chart card
    const chartCard = document.createElement('section');
    chartCard.className = 'card stack-sm';
    const cHead = document.createElement('div');
    cHead.className = 'list-card-top';
    const ct = document.createElement('h3');
    ct.textContent = `${data.days}-day appointment volume`;
    const rLbl = document.createElement('span');
    rLbl.className = 'meta-line';
    rLbl.textContent = data.rangeLabel || data.timezone;
    cHead.append(ct, rLbl);

    const bars = document.createElement('div');
    bars.className = `insights-bar-chart ${data.days === 30 ? 'cols-30' : ''}`;
    const maxCount = Math.max(1, ...data.dailyVolume.map((d) => d.count));
    for (const d of data.dailyVolume) {
      const col = document.createElement('div');
      col.className = 'insights-bar-col';
      if (data.days === 7 || d.count > 0) {
        const val = document.createElement('span');
        val.className = 'insights-bar-val';
        val.textContent = String(d.count);
        col.appendChild(val);
      }
      const track = document.createElement('div');
      track.className = 'insights-bar-track';
      const fill = document.createElement('div');
      fill.className = 'insights-bar-fill';
      fill.style.height = d.count === 0 ? '0%' : `${Math.round((d.count / maxCount) * 100)}%`;
      fill.title = `${d.label}: ${d.count}`;
      track.appendChild(fill);
      col.appendChild(track);

      if (data.days === 7) {
        const lbl = document.createElement('span');
        lbl.className = 'insights-bar-lbl';
        lbl.textContent = d.label;
        col.appendChild(lbl);
      }
      bars.appendChild(col);
    }
    chartCard.append(cHead, bars);
    leftCol.appendChild(chartCard);

    // Bottom 2-card split: (Demand + Busiest start times) | (Status breakdown)
    const split = document.createElement('div');
    split.className = 'two-col';

    const demandCard = document.createElement('section');
    demandCard.className = 'card stack-md';
    const dSec = document.createElement('div');
    dSec.className = 'stack-xs';
    const dt = document.createElement('h3');
    dt.textContent = 'Demand by specialisation';
    dSec.appendChild(dt);
    const specRows = (data.specializationDemand || []).map((s) => ({
      label: s.specialisation,
      count: s.count,
    }));
    dSec.appendChild(
      specRows.length
        ? buildHorizontalBars(specRows, Math.max(...specRows.map((r) => r.count)))
        : Object.assign(document.createElement('p'), {
            className: 'muted',
            textContent: 'No appointments yet.',
          })
    );

    const bSec = document.createElement('div');
    bSec.className = 'stack-xs';
    const bt = document.createElement('h3');
    bt.textContent = 'Busiest start times';
    bSec.appendChild(bt);
    const timeRows = (data.busiestTimes || []).map((t) => ({
      label: t.time,
      count: t.count,
    }));
    bSec.appendChild(
      timeRows.length
        ? buildHorizontalBars(timeRows, Math.max(...timeRows.map((r) => r.count)))
        : Object.assign(document.createElement('p'), {
            className: 'muted',
            textContent: 'No data yet.',
          })
    );
    demandCard.append(dSec, bSec);

    const statusCard = document.createElement('section');
    statusCard.className = 'card stack-xs';
    const st = document.createElement('h3');
    st.textContent = 'Status breakdown';
    statusCard.appendChild(st);
    const sb = data.statusBreakdown || {
      completed: data.totals.completed,
      confirmed: data.totals.confirmed,
      held: data.totals.held || 0,
      cancelled: data.totals.cancelled,
    };
    const statusRows = [
      { label: 'Completed', count: sb.completed },
      { label: 'Confirmed', count: sb.confirmed },
      { label: 'Held', count: sb.held },
      { label: 'Cancelled', count: sb.cancelled },
    ];
    statusCard.appendChild(
      buildHorizontalBars(statusRows, Math.max(1, ...statusRows.map((r) => r.count)))
    );

    split.append(demandCard, statusCard);
    leftCol.appendChild(split);

    // RIGHT COLUMN: Needs attention + Triage urgency + Summary source
    const rightCol = document.createElement('div');
    rightCol.className = 'patient-right-col';

    const attentionItems = data.attention || [];
    if (attentionItems.length > 0) {
      const first = attentionItems[0];
      const attCard = document.createElement('section');
      attCard.className = 'attention-card';
      const atTitle = document.createElement('h3');
      atTitle.textContent = 'Needs attention';
      const atText = document.createElement('p');
      atText.textContent =
        attentionItems.length === 1
          ? `1 slot is held for ${first.patientName} on ${first.displayTime} and not yet confirmed.`
          : `${attentionItems.length} slots are held awaiting confirmation — next is ${first.patientName} on ${first.displayTime}.`;
      attCard.append(atTitle, atText);

      if (callbacks?.onOpenAgenda) {
        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'btn btn-primary btn-block';
        goBtn.textContent = 'Open in agenda →';
        goBtn.addEventListener('click', () =>
          callbacks.onOpenAgenda({ focusAppointmentId: first.id })
        );
        attCard.appendChild(goBtn);
      }
      rightCol.appendChild(attCard);
    }

    const urgencyCard = document.createElement('section');
    urgencyCard.className = 'card stack-xs';
    const ut = document.createElement('h3');
    ut.textContent = 'Triage urgency';
    urgencyCard.appendChild(ut);
    const uRows = [
      { label: 'High', count: data.triageUrgency.High || 0, tone: 'danger' },
      { label: 'Medium', count: data.triageUrgency.Medium || 0, tone: 'amber' },
      { label: 'Low', count: data.triageUrgency.Low || 0, tone: '' },
    ];
    urgencyCard.appendChild(buildHorizontalBars(uRows, Math.max(1, ...uRows.map((r) => r.count))));

    const srcCard = document.createElement('section');
    srcCard.className = 'card stack-xs';
    const srct = document.createElement('h3');
    srct.textContent = 'Summary source';
    srcCard.appendChild(srct);
    const sRows = [
      { label: 'LLM-generated', count: data.aiSources.llm || 0 },
      { label: 'Rules fallback', count: data.aiSources.rules || 0 },
    ];
    srcCard.appendChild(buildHorizontalBars(sRows, Math.max(1, ...sRows.map((r) => r.count))));

    rightCol.append(urgencyCard, srcCard);
    grid.append(leftCol, rightCol);
    body.appendChild(grid);
  } catch (err) {
    loading.textContent = '';
    showToast(err.message, 'error');
  }
}
