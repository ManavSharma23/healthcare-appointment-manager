import { apiFetch } from '../api.js';
import { showToast } from '../dom.js';

export async function renderAnalyticsDashboard(container) {
  container.replaceChildren();
  const loading = document.createElement('p');
  loading.className = 'muted';
  loading.textContent = 'Loading live analytics from PostgreSQL...';
  container.appendChild(loading);

  try {
    const data = await apiFetch('/analytics/summary');
    container.replaceChildren();

    const stack = document.createElement('div');
    stack.className = 'stack-lg';

    // KPI grid
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'kpi-grid';
    const kpis = [
      ['Total Appointments', data.totals.total],
      ['Completion Rate', `${data.totals.completionRate}%`],
      ['Cancellation Rate', `${data.totals.cancellationRate}%`],
      ['Avg Slot Length', `${data.totals.avgSlotMinutes} min`],
    ];
    for (const [label, value] of kpis) {
      const card = document.createElement('div');
      card.className = 'card kpi-card';
      const l = document.createElement('span');
      l.className = 'muted';
      l.textContent = label;
      const v = document.createElement('strong');
      v.className = 'kpi-value';
      v.textContent = String(value);
      card.append(l, v);
      kpiGrid.appendChild(card);
    }

    // 7-day bar chart
    const chartCard = document.createElement('section');
    chartCard.className = 'card stack-sm';
    const ct = document.createElement('h2');
    ct.textContent = `7-Day Appointment Volume (${data.timezone})`;
    const bars = document.createElement('div');
    bars.className = 'bar-chart';
    const maxCount = Math.max(1, ...data.dailyVolume.map((d) => d.count));
    for (const d of data.dailyVolume) {
      const col = document.createElement('div');
      col.className = 'bar-col';
      const val = document.createElement('span');
      val.className = 'meta-line';
      val.textContent = String(d.count);
      const track = document.createElement('div');
      track.className = 'bar-track';
      const fill = document.createElement('div');
      fill.className = 'bar-fill';
      fill.style.height = `${Math.round((d.count / maxCount) * 100)}%`;
      track.appendChild(fill);
      const lbl = document.createElement('span');
      lbl.className = 'meta-line';
      lbl.textContent = d.label;
      col.append(val, track, lbl);
      bars.appendChild(col);
    }
    chartCard.append(ct, bars);

    // Specialisation & Triage Breakdown
    const split = document.createElement('div');
    split.className = 'two-col';

    const specCard = document.createElement('section');
    specCard.className = 'card stack-sm';
    const st = document.createElement('h3');
    st.textContent = 'Demand by Specialisation';
    specCard.appendChild(st);
    if (!data.specializationDemand.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No appointments yet.';
      specCard.appendChild(p);
    } else {
      for (const s of data.specializationDemand) {
        const row = document.createElement('div');
        row.className = 'list-card-top';
        const l = document.createElement('span');
        l.textContent = s.specialisation;
        const r = document.createElement('strong');
        r.textContent = String(s.count);
        row.append(l, r);
        specCard.appendChild(row);
      }
    }

    const aiCard = document.createElement('section');
    aiCard.className = 'card stack-sm';
    const at = document.createElement('h3');
    at.textContent = 'Triage Urgency & Summary Source';
    aiCard.appendChild(at);
    [
      ['High urgency', data.triageUrgency.High],
      ['Medium urgency', data.triageUrgency.Medium],
      ['Low urgency', data.triageUrgency.Low],
      ['LLM-generated summaries', data.aiSources.llm || 0],
      ['Rules-based fallback summaries', data.aiSources.rules || 0],
    ].forEach(([label, count]) => {
      const row = document.createElement('div');
      row.className = 'list-card-top';
      const l = document.createElement('span');
      l.textContent = label;
      const r = document.createElement('strong');
      r.textContent = String(count);
      row.append(l, r);
      aiCard.appendChild(row);
    });

    split.append(specCard, aiCard);
    stack.append(kpiGrid, chartCard, split);
    container.appendChild(stack);
  } catch (err) {
    loading.textContent = '';
    showToast(err.message, 'error');
  }
}
