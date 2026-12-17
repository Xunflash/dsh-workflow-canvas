window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  chunk: 'client.workflow.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef } = React;
    const { ui, canvas } = globalThis.__aiTheaterParts;
    const { Button, Input, Checkbox, Modal, AdvancedSection, Choice } = ui;
    const { explain } = canvas;
    const actionKeys = { start: 'runStart', pause: 'pause', resume: 'resume', apply: 'runApply' };

    function statusLabel(t, status) {
      const key = `runStatus_${status || 'idle'}`;
      return t(key) === key ? status || 'idle' : t(key);
    }

    function controlDefaults(control) {
      return Object.fromEntries(Object.entries(control?.inputSchema?.properties || {}).filter(([, field]) => field.default !== undefined).map(([name, field]) => [name, field.default]));
    }

    function validControlInput(control, input) {
      const schema = control?.inputSchema;
      if (!schema) return true;
      const fields = schema.properties || {};
      if (schema.additionalProperties === false && Object.keys(input).some((name) => !Object.hasOwn(fields, name))) return false;
      return Object.entries(fields).every(([name, field]) => {
        const value = input[name];
        if (value === undefined || value === '') return !schema.required?.includes(name);
        if (field.enum && !field.enum.includes(value)) return false;
        if (['number', 'integer'].includes(field.type)) return Number.isFinite(value) && (field.type !== 'integer' || Number.isInteger(value))
          && (field.minimum == null || value >= field.minimum) && (field.maximum == null || value <= field.maximum);
        if (field.type === 'boolean') return typeof value === 'boolean';
        return field.type === 'string' && typeof value === 'string' && (field.minLength == null || value.length >= field.minLength) && (field.maxLength == null || value.length <= field.maxLength);
      });
    }

    function ControlInputs({ t, control, input, onChange, disabled }) {
      return Object.entries(control.inputSchema?.properties || {}).map(([name, field]) => {
        const label = t(field.title || name);
        const value = input[name];
        const change = (next) => onChange({ ...input, [name]: next });
        if (field.type === 'boolean') return h(Checkbox, { key: name, label, checked: value === true, onChange: change, disabled });
        return h('label', { key: name, className: 'ait-field' }, label,
          field.enum ? h(Choice, { label, value, disabled, options: field.enum.map((option) => ({ value: option, label: String(option) })), onChange: change })
            : h(Input, {
              type: ['number', 'integer'].includes(field.type) ? 'number' : 'text',
              className: 'ait-native-input',
              value: value ?? '',
              min: field.minimum,
              max: field.maximum,
              step: field.type === 'integer' ? 1 : 'any',
              minLength: field.minLength,
              maxLength: field.maxLength,
              required: control.inputSchema.required?.includes(name),
              disabled,
              onChange: (event) => change(['number', 'integer'].includes(field.type) && event.target.value !== '' ? Number(event.target.value) : event.target.value),
            }));
      });
    }

    function evidenceUrl(frame) {
      return typeof frame?.mediaId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(frame.mediaId) ? `/ai-theater/media/${encodeURIComponent(frame.mediaId)}` : '';
    }

    function EvidenceReport({ t, report }) {
      const scoreText = Number.isFinite(report.score) ? String(report.score) : '-';
      const passed = report.passed === true;
      const incomplete = report.inspected !== true || report.contextComplete !== true || report.truncated !== false;
      const issues = report.issues || [];
      const frames = (report.frames || []).filter(evidenceUrl);
      return h('section', { className: 'ait-evidence-column' },
        h('div', { className: 'ait-evidence-head' },
          h('h4', null, t(report.label)),
          h('div', { className: 'ait-evidence-meta' },
            h('span', { className: 'ait-evidence-score' }, `${t('runScore')}: ${scoreText}`),
            h('span', { className: `ait-evidence-badge ${passed ? 'is-pass' : 'is-fail'}` }, passed ? t('runPassed') : t('runUnverified')),
          ),
        ),
        incomplete ? h('p', { className: 'ait-warn ait-evidence-warn' }, t('runIncompleteEvidence')) : null,
        report.summary ? h('p', { className: 'ait-evidence-summary' }, report.summary) : null,
        issues.length ? h('ul', { className: 'ait-evidence-issues' }, issues.map((issue, index) => {
          if (typeof issue === 'string') return h('li', { key: index, className: 'ait-evidence-issue' }, issue);
          const meta = [issue.timestamp == null ? issue.time : `${issue.timestamp}s`, issue.severity].filter(Boolean);
          const detail = [
            issue.observation || issue.description || issue.message || issue.issue,
            issue.requirement || issue.expected,
            issue.suggestion || issue.recommendation,
          ].filter(Boolean);
          return h('li', { key: index, className: 'ait-evidence-issue' },
            meta.length ? h('span', { className: 'ait-evidence-issue-meta' }, meta.join(' · ')) : null,
            detail.length ? h('span', { className: 'ait-evidence-issue-body' }, detail.join(' · ')) : null,
          );
        })) : null,
        frames.length ? h('div', { className: 'ait-evidence-frames' }, frames.map((frame, index) => h('figure', { key: frame.id || index, className: 'ait-evidence-frame' },
          h('a', { href: evidenceUrl(frame), target: '_blank', rel: 'noreferrer', className: 'ait-evidence-thumb' },
            h('img', { src: evidenceUrl(frame), alt: `${t(report.label)} ${frame.timestamp ?? ''}s`, loading: 'lazy' }),
          ),
          h('figcaption', null, frame.timestamp == null ? t('runEvidence') : `${frame.timestamp}s`),
        ))) : null,
        report.coverage?.limitations?.length ? h('p', { className: 'ait-note' }, report.coverage.limitations.join(' ')) : null,
      );
    }

    function RunEvidence({ t, item }) {
      const summaryMeta = [item.id, item.brief].filter((part) => part && part !== item.title).join(' · ');
      return h('details', { className: 'ait-case-evidence' },
        h('summary', { className: 'ait-case-summary' },
          h('span', { className: 'ait-case-title' }, item.title || item.id),
          summaryMeta ? h('span', { className: 'ait-case-meta ait-note' }, summaryMeta) : null,
        ),
        h('div', { className: 'ait-case-body' },
          item.previousRound ? h('p', { className: 'ait-warn' }, t('runPreviousEvidence')) : null,
          item.task ? h('details', { className: 'ait-details ait-case-task' }, h('summary', null, t('runTask')), h('pre', { className: 'ait-pre' }, item.task)) : null,
          item.error ? h('p', { className: 'ait-error', role: 'alert' }, item.error) : null,
          !item.reports?.length && !item.error ? h('p', { className: 'ait-note' }, t('runPendingEvidence')) : null,
          item.reports?.length ? h('div', { className: 'ait-evidence-columns' }, item.reports.map((report, index) => h(EvidenceReport, { key: index, t, report }))) : null,
        ),
      );
    }

    function RunStatus({ t, execution, busy, error, confirmation, controlInput, onInputChange, acknowledged, onAcknowledge, onRequest, onControl, onCancel, onClose }) {
      const input = { ...controlDefaults(confirmation), ...controlInput };
      const roundPct = execution.maxRounds ? Math.min(100, Math.max(0, Math.round(((execution.round || 0) / execution.maxRounds) * 100))) : 0;
      return h(Modal, {
        contentClassName: 'ait-native-modal-content',
        open: true,
        title: t('runDetails'),
        closeLabel: t('actClose'),
        onClose,
        className: 'ait-native-modal ait-run-modal',
        description: execution.title || '',
        footer: h(React.Fragment, null,
          h(Button, { variant: 'outline', onClick: onClose }, t('actClose')),
          confirmation ? h(Button, { variant: 'ghost', disabled: busy, onClick: onCancel }, t('cancel')) : null,
          confirmation ? h(Button, {
            variant: 'primary',
            disabled: busy || !acknowledged || !validControlInput(confirmation, input),
            onClick: () => onControl(confirmation.action, true, confirmation.inputSchema ? input : undefined),
          }, t(confirmation.label || actionKeys[confirmation.action] || confirmation.action)) : null,
          !confirmation ? (execution.controls || []).map((control) => h(Button, {
            key: control.action,
            variant: control.action === 'pause' ? 'outline' : 'primary',
            disabled: busy,
            onClick: () => control.confirmation || control.inputSchema ? onRequest(control) : onControl(control.action),
          }, t(control.label || actionKeys[control.action] || control.action))) : null,
        ),
      }, h('div', { className: 'ait-form' },
        h('div', { className: 'ait-run-banner' },
          h('div', { className: 'ait-run-banner-top' },
            h('span', { className: 'ait-run-status-badge', 'data-status': execution.status || 'idle', role: 'status' },
              h('span', { className: 'ait-run-status-dot', 'aria-hidden': true }),
              `${t('workflowStatus')}: ${statusLabel(t, execution.status)}`,
            ),
            execution.maxRounds ? h('span', { className: 'ait-run-round' }, `${t('workflowRound')}: ${execution.round || 0} / ${execution.maxRounds}`) : null,
          ),
          execution.maxRounds ? h('div', { className: 'ait-run-progress-track', 'aria-hidden': true },
            h('span', { className: 'ait-run-progress-fill', style: { width: `${roundPct}%` } }),
          ) : null,
        ),
        execution.metrics?.length ? h('dl', { className: 'ait-run-metrics' }, execution.metrics.map((metric, index) => h('div', { key: index, className: 'ait-run-metric-card' },
          h('dt', { className: 'ait-note' }, t(metric.label)),
          h('dd', null, metric.value),
        ))) : null,
        execution.reason ? h('p', { className: 'ait-run-reason ait-preserve-text' }, execution.reason) : null,
        confirmation ? h('section', { className: 'ait-run-confirmation' },
          confirmation.confirmation?.message ? h('p', { className: 'ait-run-confirm-msg' }, t(confirmation.confirmation.message)) : null,
          confirmation.confirmation?.scope?.length ? h('div', { className: 'ait-run-scope-list' },
            confirmation.confirmation.scope.map((entry, index) => h('span', { key: index, className: 'ait-run-scope-chip' }, entry)),
          ) : null,
          confirmation.confirmation?.limits?.length ? h('div', { className: 'ait-run-limits' },
            confirmation.confirmation.limits.map((limit, index) => h('div', { key: index, className: 'ait-run-limit-row' },
              h('span', { className: 'ait-run-limit-label ait-note' }, t(limit.label)),
              h('strong', { className: 'ait-run-limit-value' }, limit.value),
            )),
          ) : null,
          h(ControlInputs, { t, control: confirmation, input, onChange: onInputChange, disabled: busy }),
          h(Checkbox, { label: t('runConsent'), checked: acknowledged, onChange: onAcknowledge, disabled: busy }),
        ) : null,
        (execution.evidence || []).map((item) => h(RunEvidence, { key: item.id, t, item })),
        execution.reviews?.length ? h('section', { className: 'ait-run-reviews' },
          h('h3', { className: 'ait-run-section-title' }, t('runReviews')),
          h('div', { className: 'ait-run-review-list' }, execution.reviews.map((review) => {
            const findings = (Array.isArray(review.findings) ? review.findings : [review.findings]).filter(Boolean);
            const verdict = String(review.verdict || '').toLowerCase();
            const verdictClass = verdict.includes('pass') || verdict.includes('approve') ? 'is-pass' : verdict.includes('reject') || verdict.includes('fail') ? 'is-fail' : '';
            return h('article', { key: review.id, className: 'ait-run-review-card' },
              h('header', { className: 'ait-run-review-head' },
                h('strong', { className: 'ait-run-review-id' }, review.id),
                review.verdict ? h('span', { className: `ait-evidence-badge ${verdictClass}` }, review.verdict) : null,
              ),
              findings.length ? h('ul', { className: 'ait-evidence-issues' }, findings.map((finding, index) => h('li', { key: index }, typeof finding === 'string' ? finding : finding.message || finding.description || finding.observation || JSON.stringify(finding)))) : null,
            );
          })),
        ) : null,
        h(AdvancedSection, { title: t('runEvidence') },
          h('ol', { className: 'ait-run' }, (execution.history || []).slice(-30).map((event, index) => h('li', { key: index }, [event.at, event.nodeTitle || event.nodeId, event.kind, event.message].filter(Boolean).join(' · ')))),
          h('pre', { className: 'ait-pre' }, JSON.stringify({ usage: execution.usage, details: execution.details }, null, 2)),
        ),
        error ? h('p', { className: 'ait-error', role: 'alert' }, error) : null,
      ));
    }

    function RunDialog({ t, project, request: rpc, onStatus, onClose }) {
      const [execution, setExecution] = useState(project.execution || {});
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [confirmation, setConfirmation] = useState(null);
      const [controlInput, setControlInput] = useState({});
      const [acknowledged, setAcknowledged] = useState(false);
      const actionRef = useRef(0);
      useEffect(() => {
        let stopped = false;
        async function refresh() {
          const ticket = actionRef.current;
          try {
            const result = await rpc('workflowStatus', { projectId: project.id });
            if (stopped || ticket !== actionRef.current) return;
            if (result.ok === false) throw Object.assign(new Error(result.error), { detail: result.detail });
            setExecution(result.execution || {});
            setError('');
            onStatus?.(result);
          } catch (caught) { if (!stopped && ticket === actionRef.current) setError(explain(t, caught.message, caught.detail)); }
        }
        refresh();
        const timer = setInterval(refresh, 4000);
        return () => { stopped = true; actionRef.current += 1; clearInterval(timer); };
      }, [project.id]);
      async function control(action, confirmed = false, input) {
        const ticket = ++actionRef.current;
        setBusy(true); setError('');
        try {
          const result = await rpc('workflowControl', { projectId: project.id, action, confirmed, ...(input != null ? { input } : {}) });
          if (ticket !== actionRef.current) return;
          if (result.ok === false) {
            if (result.execution) setExecution(result.execution);
            throw Object.assign(new Error(result.error), { detail: result.detail });
          }
          setExecution(result.execution || {});
          setConfirmation(null); setControlInput({}); setAcknowledged(false);
          onStatus?.(result);
        } catch (caught) { if (ticket === actionRef.current) setError(explain(t, caught.message, caught.detail)); }
        finally { if (ticket === actionRef.current) setBusy(false); }
      }
      return h(RunStatus, {
        t, execution, busy, error, confirmation, controlInput, acknowledged,
        onAcknowledge: setAcknowledged,
        onInputChange: (input) => { setControlInput(input); setAcknowledged(false); },
        onRequest: (control) => { setConfirmation(control); setControlInput(controlDefaults(control)); setAcknowledged(false); },
        onControl: control,
        onCancel: () => { setConfirmation(null); setControlInput({}); setAcknowledged(false); },
        onClose,
      });
    }
    return { RunDialog, RunStatus, RunEvidence, EvidenceReport, ControlInputs, controlDefaults, validControlInput, evidenceUrl, statusLabel };
  },
});
