// A separate backend experiment; no game state or random draws are changed.
export function mountProbeLab({ doc, bridge, offerDownload }) {
  const root = doc.getElementById('probe-lab');
  const byId = id => doc.getElementById(id);
  const run = byId('lab-run');
  const collect = byId('lab-collect');
  const download = byId('lab-download');
  const depth = byId('lab-depth');
  const shots = byId('lab-shots');
  const status = byId('lab-status');
  let busy = false;
  let attempted = false;
  let record = null;
  let requestedSettings = null;

  function controls() {
    run.disabled = !bridge || busy || attempted;
    depth.disabled = shots.disabled = busy || attempted;
    collect.disabled = Boolean(!bridge || busy || !attempted || (record && !['pending', 'retrieval_failed'].includes(record.status)));
    download.disabled = busy || !record;
  }

  function percent(value) { return `${(100 * value).toFixed(2)}%`; }

  function showRecord(value) {
    if (!value || value.schema !== 'roost-probe-lab') throw new Error('Unexpected experiment record.');
    record = value;
    if (requestedSettings && (value.depth !== requestedSettings.depth || value.requested_shots !== requestedSettings.shots)) throw new Error('Returned record does not match the requested depth and shots. Comparison refused.');
    const detail = value.error ? ` ${value.error}` : '';
    status.textContent = `${value.status}. Job: ${value.job_id ?? 'not available'}.${detail}`;
    byId('lab-execution').textContent = value.execution_label;
    const body = byId('lab-results');
    body.replaceChildren();
    if (value.analysis) {
      if (value.status !== 'complete') throw new Error('Analysis arrived without a complete experiment.');
      for (const row of value.analysis.rows) {
        const tr = doc.createElement('tr');
        const interval = row.wilson_95 ? `${percent(row.wilson_95[0])}–${percent(row.wilson_95[1])}` : 'Not established';
        for (const text of [row.label, percent(row.fraction), percent(row.ideal), percent(row.incoherent), interval]) {
          const td = doc.createElement('td');
          td.textContent = text;
          tr.append(td);
        }
        body.append(tr);
      }
      byId('lab-summary').textContent = `${value.analysis.returned_total} returned counts per probe; depth ${value.depth}; ${value.logical_circuit.qubits} logical qubits. Constant-bit agreement ${percent(value.analysis.mapping.agreement_fraction)}. No postselection or correctness verdict.`;
    } else {
      byId('lab-summary').textContent = 'No completed comparison. The downloadable record retains the current job, raw counts, and errors.';
    }
    byId('lab-output').hidden = false;
  }

  async function request(action) {
    if (busy) return;
    busy = true;
    controls();
    try {
      const value = await action();
      showRecord(typeof value === 'string' ? JSON.parse(value) : value);
    } catch (error) {
      status.textContent = `Experiment unavailable: ${error.message}. No replacement simulation was used.`;
    } finally {
      busy = false;
      controls();
    }
  }

  root.addEventListener('keydown', event => event.stopPropagation());
  run.addEventListener('click', () => {
    if (busy || attempted || !bridge) return;
    // Lock before awaiting: a failed bridge call may still have submitted a job.
    attempted = true;
    record = null;
    requestedSettings = { depth: Number(depth.value), shots: Number(shots.value) };
    byId('lab-results').replaceChildren();
    byId('lab-output').hidden = true;
    status.textContent = 'Submitting one probe experiment…';
    request(() => bridge.submit(requestedSettings.depth, requestedSettings.shots));
  });
  collect.addEventListener('click', () => request(() => bridge.collect()));
  download.addEventListener('click', async () => {
    if (busy || !record) return;
    busy = true;
    controls();
    try {
      await offerDownload(`roost-probe-lab-d${record.depth}.json`, 'application/json', JSON.stringify(record, null, 2));
      status.textContent = 'Experiment record offered for download. Keep it before Stop or reload.';
    } catch (error) { status.textContent = `Download failed: ${error.message}`; }
    finally { busy = false; controls(); }
  });
  status.textContent = bridge ? 'Ready. No backend job has run yet.' : 'This page has no Qiskit backend, so it does not submit jobs.';
  controls();
  return { getRecord: () => record };
}
