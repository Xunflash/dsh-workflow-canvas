window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  chunk: 'client.settings.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useState } = React;
    const { canvas } = globalThis.__aiTheaterParts;
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives');
    const { Button, Checkbox, Input, Menu, Switch, IconChevronDownOutlineRegular } = primitives;

    const ERROR_KEYS = {
      'bad-url': 'badUrl',
      loadFailed: 'loadFailed',
    };

    async function rpc(method, params) {
      return canvas.rpc(method, params);
    }

    function explainError(t, error, detail) {
      const key = ERROR_KEYS[error];
      const text = key ? t(key) : (error ? String(error) : '');
      if (detail && detail !== error) return [text, detail].filter(Boolean).join(' ');
      return text || detail || '';
    }

    function minutesOf(value) {
      const parsed = Math.round(Number(value));
      if (!Number.isFinite(parsed)) return 0;
      return Math.max(0, parsed);
    }

    function toggleSkill(assignments, type, name, checked) {
      const current = new Set(assignments[type] || []);
      if (checked) current.add(name);
      else current.delete(name);
      return { ...assignments, [type]: [...current] };
    }

    function Field({ label, hint, children }) {
      return h('label', { className: 'ait-settings-field' },
        h('span', { className: 'ait-settings-label' }, label),
        children,
        hint ? h('span', { className: 'ait-settings-hint' }, hint) : null,
      );
    }

    function Choice({ label, value, options, disabled, onChange }) {
      const [open, setOpen] = useState(false);
      const current = options.find((item) => item.value === value);
      return h('div', { className: 'ait-settings-field' },
        h('span', { className: 'ait-settings-label' }, label),
        h(Menu, {
          open,
          portal: true,
          selectedId: value,
          onClose: () => setOpen(false),
          onSelect: (id) => {
            onChange(id);
            setOpen(false);
          },
          items: options.map((item) => ({ id: item.value, label: item.label })),
          anchor: h(Button, {
            type: 'button',
            variant: 'outline',
            disabled,
            className: 'ait-choice',
            'aria-label': label,
            'aria-haspopup': 'menu',
            'aria-expanded': open,
            onPointerDown: (event) => {
              event.preventDefault();
              event.stopPropagation();
              setOpen((currentOpen) => !currentOpen);
            },
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setOpen((currentOpen) => !currentOpen);
              }
            },
          },
            h('span', { className: 'ait-choice-value' }, current ? current.label : value),
            IconChevronDownOutlineRegular ? h(IconChevronDownOutlineRegular, { size: 14 }) : null,
          ),
        }),
      );
    }

    function CanvasSettings(props) {
      const sessions = props.useSessions((snapshot) => snapshot);
      const binding = canvas.canvasBinding(sessions);
      return h(SessionSettings, { ...props, key: binding.key, sessionId: binding.sessionId });
    }

    function SessionSettings({ t, close, sessionId }) {
      void close;
      const [status, setStatus] = useState('loading');
      const [loadError, setLoadError] = useState('');
      const [settings, setSettings] = useState(null);
      const [nodeTypes, setNodeTypes] = useState([]);
      const [runMode, setRunMode] = useState('auto');
      const [planInterview, setPlanInterview] = useState(true);
      const [agentMinutes, setAgentMinutes] = useState('0');
      const [skillMode, setSkillMode] = useState('free');
      const [assignments, setAssignments] = useState({});
      const [notice, setNotice] = useState('');
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);

      function fill(next, types) {
        const settingsNext = next || {};
        setSettings(settingsNext);
        if (types) setNodeTypes(types);
        setRunMode(settingsNext.runMode === 'manual' ? 'manual' : 'auto');
        setPlanInterview(settingsNext.planInterview !== false);
        setAgentMinutes(String(minutesOf(Number(settingsNext.agentTimeoutMs ?? 0) / 60000)));
        setSkillMode(settingsNext.skillMode === 'preset' ? 'preset' : 'free');
        setAssignments(settingsNext.skillAssignments && typeof settingsNext.skillAssignments === 'object' ? settingsNext.skillAssignments : {});
      }

      async function load() {
        setStatus('loading');
        setLoadError('');
        setError('');
        try {
          const result = await rpc('settings', { sessionId });
          if (result.ok === false) {
            setStatus('error');
            setLoadError(explainError(t, result.error, result.detail));
            return;
          }
          fill(result.settings, result.nodeTypes || []);
          setStatus('ready');
        } catch (caught) {
          setStatus('error');
          setLoadError(explainError(t, caught?.message || 'loadFailed', caught?.detail));
        }
      }

      useEffect(() => {
        load();
      }, []);

      async function commit(patch) {
        setBusy(true);
        setNotice('');
        setError('');
        try {
          const result = await rpc('settings', { ...patch, sessionId });
          if (result.ok === false) {
            setError(explainError(t, result.error, result.detail));
            return;
          }
          fill(result.settings || settings, result.nodeTypes || nodeTypes);
          setNotice(t('saved'));
        } catch (caught) {
          setError(explainError(t, caught?.message || 'loadFailed', caught?.detail));
        } finally {
          setBusy(false);
        }
      }

      function save() {
        const minutes = minutesOf(agentMinutes);
        setAgentMinutes(String(minutes));
        return commit({
          runMode,
          planInterview,
          agentTimeoutMs: minutes * 60000,
          skillMode,
          skillAssignments: assignments,
        });
      }

      if (status === 'loading') {
        return h('section', { className: 'ait-settings-page', 'aria-label': t('settings') },
          h('header', { className: 'ait-settings-header' },
            h('h2', { className: 'ait-settings-title' }, t('settings')),
          ),
          h('div', { className: 'ait-settings-card ait-settings-state' },
            h('p', { className: 'ait-settings-hint' }, t('loading')),
          ),
        );
      }
      if (status === 'error') {
        return h('section', { className: 'ait-settings-page', 'aria-label': t('settings') },
          h('header', { className: 'ait-settings-header' },
            h('h2', { className: 'ait-settings-title' }, t('settings')),
          ),
          h('div', { className: 'ait-settings-card ait-settings-state' },
            h('p', { className: 'ait-settings-feedback ait-error', role: 'alert' }, loadError || t('loadFailed')),
            h('div', { className: 'ait-settings-state-actions' },
              h(Button, { type: 'button', variant: 'outline', size: 'sm', onClick: load }, t('retry')),
            ),
          ),
        );
      }

      const skills = settings?.skills || [];
      const presetTypes = (nodeTypes || []).filter((item) => item && item.addable && (item.group === 'text' || item.group === 'media' || item.group === 'agent'));

      return h('section', { className: 'ait-settings-page', 'aria-label': t('settings') },
        h('header', { className: 'ait-settings-header' },
          h('h2', { className: 'ait-settings-title' }, t('settings')),
        ),
        h('div', { className: 'ait-settings-card' },
          h('header', { className: 'ait-settings-card-head' },
            h('h3', { className: 'ait-settings-card-title' }, t('settingsRuntime')),
            h('p', { className: 'ait-settings-card-desc' }, t('settingsRuntimeDesc')),
          ),
          h('div', { className: 'ait-settings-card-body' },
            h('div', { className: 'ait-settings-grid-2 ait-settings-runtime-row' },
              h('div', { className: 'ait-settings-field' },
                h('span', { className: 'ait-settings-label' }, t('runMode')),
                h('div', { className: 'ait-settings-switch-wrap' },
                  h(Switch, {
                    checked: runMode === 'auto',
                    disabled: busy,
                    label: runMode === 'auto' ? t('runAuto') : t('runManual'),
                    onChange: (on) => setRunMode(on ? 'auto' : 'manual'),
                  }),
                ),
                runMode === 'auto' ? h('p', { className: 'ait-settings-hint' }, t('runAutoHint')) : null,
              ),
              h(Field, { label: t('agentTimeout'), hint: t('agentTimeoutHint') },
                h(Input, {
                  className: 'ait-native-input',
                  type: 'number',
                  min: 0,
                  value: agentMinutes,
                  disabled: busy,
                  'aria-label': t('agentTimeout'),
                  onChange: (event) => setAgentMinutes(event.target.value),
                }),
              ),
            ),
            h('div', { className: 'ait-settings-field' },
              h('span', { className: 'ait-settings-label' }, t('planInterview')),
              h('div', { className: 'ait-settings-switch-wrap' },
                h(Switch, {
                  checked: planInterview,
                  disabled: busy,
                  label: planInterview ? t('planInterviewOn') : t('planInterviewOff'),
                  onChange: (on) => setPlanInterview(Boolean(on)),
                }),
              ),
              h('p', { className: 'ait-settings-hint' }, t('planInterviewHint')),
            ),
          ),
        ),
        h('div', { className: 'ait-settings-card' },
          h('header', { className: 'ait-settings-card-head' },
            h('h3', { className: 'ait-settings-card-title' }, t('settingsSkills')),
            h('p', { className: 'ait-settings-card-desc' }, t('settingsSkillsDesc')),
          ),
          h('div', { className: 'ait-settings-card-body' },
            h(Choice, {
              label: t('skillMode'),
              value: skillMode,
              disabled: busy,
              onChange: setSkillMode,
              options: [
                { value: 'free', label: t('skillFree') },
                { value: 'preset', label: t('skillPreset') },
              ],
            }),
            skills.length ? null : h('p', { className: 'ait-settings-hint ait-settings-empty' }, t('skillEmpty')),
            skillMode === 'free' ? h('p', { className: 'ait-settings-hint' }, t('skillFreeHint')) : null,
            skillMode === 'preset'
              ? (presetTypes.length && skills.length
                ? h('div', { className: 'ait-settings-preset-grid' }, presetTypes.map((item) => h('fieldset', { key: item.id, className: 'ait-settings-preset-card' },
                  h('legend', { className: 'ait-settings-preset-legend' }, item.label || (item.labelKey ? t(item.labelKey) : item.id)),
                  skills.map((skill) => h(Checkbox, {
                    key: skill.name,
                    disabled: busy,
                    checked: (assignments[item.id] || []).includes(skill.name),
                    label: skill.description ? `${skill.name} - ${skill.description}` : skill.name,
                    onChange: (checked) => setAssignments((prev) => toggleSkill(prev, item.id, skill.name, checked)),
                  })),
                )))
                : null)
              : (skills.length
                ? h('ul', { className: 'ait-settings-skill-catalog' }, skills.map((skill) => h('li', { key: skill.name, className: 'ait-settings-skill-item' },
                  h('strong', { className: 'ait-settings-skill-name' }, skill.name),
                  skill.description ? h('span', { className: 'ait-settings-skill-desc' }, skill.description) : null,
                )))
                : null),
          ),
        ),
        h('footer', { className: 'ait-settings-footer' },
          h('div', { className: 'ait-settings-footer-left' },
            error ? h('span', { className: 'ait-settings-feedback ait-error', role: 'alert' }, error) : null,
            notice ? h('span', { className: 'ait-settings-feedback ait-settings-saved', role: 'status' }, notice) : null,
          ),
          h('div', { className: 'ait-settings-footer-right' },
            h(Button, { type: 'button', variant: 'primary', disabled: busy, onClick: save }, t('save')),
          ),
        ),
      );
    }

    return { CanvasSettings };
  },
});
