import { apiFetch, downloadAuthenticatedFile } from '../api.js?v=20261228';
import { animateCountUp, createSkeletonList, showToast } from '../dom.js?v=20261228';

let activeDays = 7;

function formatTzShort(tz) {
  return tz === 'Asia/Kolkata' ? 'IST' : tz || 'IST';
}

function buildHorizontalBars(rows, maxVal, toneClass = '') {
  const wrap = document.createElement('div');
  wrap.className = 'stack-xs';
  for (const r of rows) {
    const line = document.createElement('div');
    line.className = 'hbar-row hbar-row-clean';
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

  // Header row with 7d / 30d segmented toggle + Export CSV
  const header = document.createElement('header');
  header.className = 'greeting-row greeting-row-clean';
  const hLeft = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'greeting-title';
  h1.textContent = 'Insights';
  const sub = document.createElement('p');
  sub.className = 'greeting-sub';
  sub.textContent = `Loading ${activeDays}-day clinical summary...`;
  hLeft.append(h1, sub);

  const rangeControls = document.createElement('div');
  rangeControls.className = 'insights-header-controls';

  const segGroup = document.createElement('div');
  segGroup.className = 'segmented-range';
  segGroup.setAttribute('role', 'group');
  segGroup.setAttribute('aria-label', 'Date range');
  const btn7 = document.createElement('button');
  btn7.type = 'button';
  btn7.className = `seg-range-btn ${activeDays === 7 ? 'active' : ''}`;
  btn7.textContent = '7 days';
  const btn30 = document.createElement('button');
  btn30.type = 'button';
  btn30.className = `seg-range-btn ${activeDays === 30 ? 'active' : ''}`;
  btn30.textContent = '30 days';
  segGroup.append(btn7, btn30);

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'range-btn';
  exportBtn.textContent = 'Export CSV';

  btn7.addEventListener('click', () => {
    if (activeDays === 7) return;
    activeDays = 7;
    renderAnalyticsDashboard(container, publicConfig, callbacks);
  });
  btn30.addEventListener('click', () => {
    if (activeDays === 30) return;
    activeDays = 30;
    renderAnalyticsDashboard(container, publicConfig, callbacks);
  });
  exportBtn.addEventListener('click', () =>
    downloadAuthenticatedFile(
      `/analytics/summary?days=${activeDays}&format=csv`,
      `pulsecare-insights-${activeDays}d.csv`
    ).catch((e) => showToast(e.message, 'error'))
  );

  rangeControls.append(segGroup, exportBtn);
  header.append(hLeft, rangeControls);
  container.appendChild(header);

  const body = document.createElement('div');
  body.className = 'stack-md';
  body.appendChild(createSkeletonList(3));
  container.appendChild(body);

  try {
    const data = await apiFetch(`/analytics/summary?days=${activeDays}`);
    sub.textContent = `${data.rangeFullLabel || data.rangeLabel} · times in ${formatTzShort(data.timezone || tz)}${data.scopedToDoctor ? '' : ' · clinic-wide'}`;
    body.replaceChildren();

    // 1. Unified 4-metric KPI strip
    const kpiStrip = document.createElement('div');
    kpiStrip.className = 'insights-kpi-strip';
    [
      ['Total appointments', data.totals.total, '', 'All statuses'],
      [
        'Completion rate',
        data.totals.completionRate,
        '%',
        `${data.totals.completed} of ${data.totals.total}`,
      ],
      [
        'Cancellation rate',
        data.totals.cancellationRate,
        '%',
        `${data.totals.cancelled} of ${data.totals.total}`,
      ],
      ['Average slot length', data.totals.avgSlotMinutes, ' min', 'Per appointment'],
    ].forEach(([lbl, rawVal, suffix, note]) => {
      const cell = document.createElement('div');
      cell.className = 'insights-kpi-cell';
      const l = document.createElement('span');
      l.className = 'insights-kpi-label';
      l.textContent = lbl;
      const v = document.createElement('strong');
      v.className = 'insights-kpi-val';
      animateCountUp(v, rawVal, suffix);
      const n = document.createElement('span');
      n.className = 'insights-kpi-sub';
      n.textContent = note;
      cell.append(l, v, n);
      kpiStrip.appendChild(cell);
    });
    body.appendChild(kpiStrip);

    // Optional compact Needs Attention strip when held slots exist
    const attentionItems = data.attention || [];
    if (attentionItems.length > 0) {
      const first = attentionItems[0];
      const attCard = document.createElement('section');
      attCard.className = 'attention-card attention-strip';
      const attCopy = document.createElement('div');
      const atTitle = document.createElement('strong');
      atTitle.textContent = 'Needs attention: ';
      const atText = document.createElement('span');
      atText.textContent =
        attentionItems.length === 1
          ? `1 slot is held for ${first.patientName} on ${first.displayTime} and not yet confirmed.`
          : `${attentionItems.length} slots are held awaiting confirmation — next is ${first.patientName} on ${first.displayTime}.`;
      attCopy.append(atTitle, atText);
      attCard.appendChild(attCopy);

      if (callbacks?.onOpenAgenda) {
        const goBtn = document.createElement('button');
        goBtn.type = 'button';
        goBtn.className = 'btn btn-primary btn-sm';
        goBtn.textContent = 'Open in agenda →';
        goBtn.addEventListener('click', () =>
          callbacks.onOpenAgenda({ focusAppointmentId: first.id })
        );
        attCard.appendChild(goBtn);
      }
      body.appendChild(attCard);
    }

    // 2. Main asymmetric row: Appointments per day + Combined Status & Triage urgency panel
    const mainRow = document.createElement('div');
    mainRow.className = 'insights-grid insights-grid-equal';

    const chartCard = document.createElement('section');
    chartCard.className = 'card insights-chart-card stack-sm';
    const ct = document.createElement('h3');
    ct.textContent = 'Appointments per day';
    chartCard.appendChild(ct);

    const chartOuter = document.createElement('div');
    chartOuter.className = 'insights-baseline-wrap';

    const barsRow = document.createElement('div');
    barsRow.className = `insights-bar-chart-clean ${data.days === 30 ? 'cols-30' : ''}`;
    const maxCount = Math.max(1, ...data.dailyVolume.map((d) => d.count));

    const labelsRow = document.createElement('div');
    labelsRow.className = `insights-bar-labels ${data.days === 30 ? 'cols-30' : ''}`;

    data.dailyVolume.forEach((d, idx) => {
      const col = document.createElement('div');
      col.className = 'insights-clean-col';
      const val = document.createElement('span');
      val.className = `insights-clean-val ${d.count > 0 ? 'has-val' : ''}`;
      val.textContent = data.days === 7 || d.count > 0 ? String(d.count) : '';

      const bar = document.createElement('div');
      bar.className = 'insights-clean-bar';
      const pxHeight = d.count === 0 ? 0 : Math.max(16, Math.round((d.count / maxCount) * 184));
      bar.style.height = `${pxHeight}px`;
      bar.style.setProperty('--bar-delay', `${idx * 24}ms`);
      bar.title = `${d.label}: ${d.count}`;
      col.append(val, bar);
      barsRow.appendChild(col);

      const lbl = document.createElement('span');
      lbl.className = 'insights-clean-lbl';
      if (data.days === 7 || idx === 0 || idx === data.dailyVolume.length - 1 || idx % 5 === 0) {
        lbl.textContent = d.label;
      }
      labelsRow.appendChild(lbl);
    });

    chartOuter.append(barsRow, labelsRow);
    chartCard.appendChild(chartOuter);

    // Combined Status + Triage Urgency Panel
    const statusUrgencyCard = document.createElement('section');
    statusUrgencyCard.className = 'card stack-md';

    const statusSec = document.createElement('div');
    statusSec.className = 'stack-xs';
    const st = document.createElement('h3');
    st.textContent = 'Status';
    statusSec.appendChild(st);
    const sb = data.statusBreakdown || {
      completed: data.totals.completed,
      confirmed: data.totals.confirmed,
      held: data.totals.held || 0,
      cancelled: data.totals.cancelled,
    };
    const statusRows = [
      { label: 'Confirmed', count: sb.confirmed },
      { label: 'Completed', count: sb.completed },
      { label: 'Held', count: sb.held },
      { label: 'Cancelled', count: sb.cancelled },
    ];
    statusSec.appendChild(
      buildHorizontalBars(statusRows, Math.max(1, ...statusRows.map((r) => r.count)))
    );

    const urgencySec = document.createElement('div');
    urgencySec.className = 'insights-panel-divider stack-xs';
    const ut = document.createElement('h3');
    ut.textContent = 'Triage urgency';
    urgencySec.appendChild(ut);
    const uRows = [
      { label: 'High', count: data.triageUrgency.High || 0, tone: 'danger' },
      { label: 'Medium', count: data.triageUrgency.Medium || 0, tone: 'amber' },
      { label: 'Low', count: data.triageUrgency.Low || 0, tone: '' },
    ];
    urgencySec.appendChild(buildHorizontalBars(uRows, Math.max(1, ...uRows.map((r) => r.count))));

    statusUrgencyCard.append(statusSec, urgencySec);
    mainRow.append(chartCard, statusUrgencyCard);
    body.appendChild(mainRow);

    // 3. Bottom 3-column row: Demand by speciality | Busiest start times | Summary source
    const bottomRow = document.createElement('div');
    bottomRow.className = 'insights-bottom-row';

    const specCard = document.createElement('section');
    specCard.className = 'card stack-xs';
    const dt = document.createElement('h3');
    dt.textContent = 'Demand by speciality';
    specCard.appendChild(dt);
    const specRows = (data.specializationDemand || []).map((s) => ({
      label: s.specialisation,
      count: s.count,
    }));
    specCard.appendChild(
      specRows.length
        ? buildHorizontalBars(specRows, Math.max(1, ...specRows.map((r) => r.count)))
        : Object.assign(document.createElement('p'), {
            className: 'muted',
            textContent: 'No appointments in this range.',
          })
    );

    const busiestCard = document.createElement('section');
    busiestCard.className = 'card stack-xs';
    const bt = document.createElement('h3');
    bt.textContent = 'Busiest start times';
    busiestCard.appendChild(bt);
    const times = data.busiestTimes || [];
    if (!times.length) {
      busiestCard.appendChild(
        Object.assign(document.createElement('p'), {
          className: 'muted',
          textContent: 'No start times recorded in this range.',
        })
      );
    } else {
      const tList = document.createElement('div');
      tList.className = 'busiest-list';
      times.forEach((t) => {
        const row = document.createElement('div');
        row.className = 'busiest-row';
        const tm = document.createElement('span');
        tm.textContent = t.time;
        const cnt = document.createElement('strong');
        cnt.textContent = `${t.count} visit${t.count === 1 ? '' : 's'}`;
        row.append(tm, cnt);
        tList.appendChild(row);
      });
      busiestCard.appendChild(tList);
    }

    const srcCard = document.createElement('section');
    srcCard.className = 'card stack-xs';
    const srct = document.createElement('h3');
    srct.textContent = 'Summary source';
    srcCard.appendChild(srct);
    const sRows = [
      { label: 'Rules fallback', count: data.aiSources.rules || 0 },
      { label: 'LLM-generated', count: data.aiSources.llm || 0 },
    ];
    srcCard.appendChild(buildHorizontalBars(sRows, Math.max(1, ...sRows.map((r) => r.count))));

    bottomRow.append(specCard, busiestCard, srcCard);
    body.appendChild(bottomRow);
  } catch (err) {
    body.replaceChildren();
    showToast(err.message, 'error');
  }
}
