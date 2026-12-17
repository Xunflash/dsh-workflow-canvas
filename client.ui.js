window.__ModuleLoader__.load({
  id: '@local/ai-theater-canvas',
  chunk: 'client.ui.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState } = React;
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives');
    const { Button, Input, Checkbox, Modal, Menu, DisclosureRow, IconChevronDownOutlineRegular } = primitives;

    function AdvancedSection({ title, children, className = '' }) {
      const [open, setOpen] = useState(false);
      const classes = className ? `ait-advanced ${className}` : 'ait-advanced';
      return h(DisclosureRow, {
        title, open, expandable: true, expandOnRowClick: true,
        onToggle: () => setOpen((value) => !value),
        className: classes,
      }, open ? h('div', { className: 'ait-advanced-content' }, children) : null);
    }

    function Choice({ value, options = [], onChange, label, disabled }) {
      const [open, setOpen] = useState(false);
      const current = options.find((item) => item.value === value);
      const ids = options.map((item, index) => ({ ...item, id: `choice-${index}` }));
      return h(Menu, {
        open, portal: true, autoFocus: true,
        selectedId: ids.find((item) => item.value === value)?.id,
        items: ids.map((item) => ({ id: item.id, label: item.label, disabled: item.disabled })),
        onClose: () => setOpen(false),
        onSelect: (id) => {
          const selected = ids.find((item) => item.id === id);
          if (selected) onChange(selected.value);
          setOpen(false);
        },
        anchor: h(Button, {
          variant: 'outline', size: 'sm', disabled, className: 'ait-choice',
          'aria-label': label, 'aria-haspopup': 'menu', 'aria-expanded': open,
          onClick: (event) => { event.stopPropagation(); setOpen((next) => !next); },
        },
        h('span', { className: 'ait-choice-value' }, current?.label ?? value ?? ''),
        h('span', { className: 'ait-choice-chevron', 'data-open': open ? '1' : undefined, 'aria-hidden': true },
          h(IconChevronDownOutlineRegular, { size: 14 }))),
      });
    }

    return { Button, Input, Checkbox, Modal, Menu, AdvancedSection, Choice };
  },
});
