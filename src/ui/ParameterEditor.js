import { parameterDefinitions, getParametersByGroup, getDefaultConfig } from './params.js';
import { PresetManager } from './PresetManager.js';
import { confirmOnSecondClick } from './controls.js';

/**
 * Parameter editor UI component.
 * Renders collapsible parameter groups with sliders.
 */
export class ParameterEditor {
  constructor(containerSelector, state, onConfigChange) {
    this.container = document.querySelector(containerSelector);
    this.state = state;
    this.onConfigChange = onConfigChange;
    this.presetManager = new PresetManager();
    this.advancedMode = false;
    this.filterQuery = '';
    this.expandedGroups = new Set();
    this.defaults = getDefaultConfig();

    if (!this.container) {
      throw new Error(`Container "${containerSelector}" not found`);
    }

    this.initializeExpandedGroups();
    this.render();
  }

  render() {
    this.container.innerHTML = '';
    this.container.className = 'parameter-editor';

    // Same reading order as the left palette: presets, then the parameters
    // (search, advanced switch, groups), each under a section title.
    this.container.appendChild(sectionTitle('Presets', 'saved in this browser'));
    this.renderPresetControls();

    this.container.appendChild(sectionTitle('Parameters', 'drag or type a value'));
    const filter = document.createElement('input');
    filter.type = 'search';
    filter.className = 'param-filter';
    filter.placeholder = 'Filter parameters';
    filter.setAttribute('aria-label', 'Filter parameters');
    filter.value = this.filterQuery;
    this.container.appendChild(filter);

    this.renderAdvancedToggle();

    this.groupsContainer = document.createElement('div');
    this.groupsContainer.className = 'parameter-groups';
    this.container.appendChild(this.groupsContainer);
    filter.addEventListener('input', () => {
      this.filterQuery = filter.value;
      this.renderParameterGroups();
    });
    this.renderParameterGroups();
  }

  syncFromState() {
    Object.keys(parameterDefinitions).forEach((key) => {
      const value = this.state.config[key];
      if (!Number.isFinite(value)) return;
      const slider = document.getElementById(`param-${key}-range`);
      const input = document.getElementById(`param-${key}-number`);
      if (slider) slider.value = value;
      if (input) input.value = value;
    });
  }

  renderPresetControls() {
    const presetDiv = document.createElement('div');
    presetDiv.className = 'preset-controls';

    const label = document.createElement('label');
    label.textContent = 'Preset';
    label.className = 'visually-hidden';
    label.htmlFor = 'presetSelect';

    const select = document.createElement('select');
    select.id = 'presetSelect';
    select.innerHTML = '<option value="">Select preset</option>';

    const presets = this.presetManager.getPresetNames();
    presets.forEach(name => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      select.appendChild(option);
    });

    select.addEventListener('change', e => {
      loadBtn.disabled = !e.target.value;
      deleteBtn.disabled = !e.target.value;
    });

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.textContent = 'Load';
    loadBtn.disabled = true;
    loadBtn.addEventListener('click', () => {
      if (select.value) this.loadPreset(select.value);
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.textContent = 'Save';
    saveBtn.addEventListener('click', () => this.showSavePresetDialog());

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.textContent = 'Delete';
    deleteBtn.disabled = true;
    deleteBtn.addEventListener('click', () => {
      const selected = select.value;
      if (selected) {
        this.presetManager.deletePreset(selected);
        this.render();
      }
    });

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.textContent = 'Reset all to defaults';
    resetBtn.className = 'reset-btn';
    resetBtn.title = 'Click twice to put every parameter back to its default';
    confirmOnSecondClick(resetBtn, () => this.resetToDefaults());

    presetDiv.appendChild(label);
    presetDiv.appendChild(select);
    presetDiv.appendChild(loadBtn);
    presetDiv.appendChild(saveBtn);
    presetDiv.appendChild(deleteBtn);
    presetDiv.appendChild(resetBtn);

    this.container.appendChild(presetDiv);
  }

  renderAdvancedToggle() {
    const toggleDiv = document.createElement('div');
    toggleDiv.className = 'advanced-toggle';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.id = 'advancedToggle';
    checkbox.checked = this.advancedMode;
    checkbox.addEventListener('change', e => {
      this.advancedMode = e.target.checked;
      this.render();
    });

    const label = document.createElement('label');
    label.htmlFor = 'advancedToggle';
    label.textContent = 'Show advanced parameters';

    toggleDiv.appendChild(checkbox);
    toggleDiv.appendChild(label);

    this.container.appendChild(toggleDiv);
  }

  renderParameterGroups() {
    this.groupsContainer.innerHTML = '';
    const query = this.filterQuery.trim().toLowerCase();
    const grouped = getParametersByGroup(this.advancedMode || Boolean(query));
    if (query) {
      for (const group of Object.keys(grouped)) {
        grouped[group] = grouped[group].filter(param =>
          `${group} ${param.label} ${param.key} ${param.description}`.toLowerCase().includes(query));
        if (grouped[group].length === 0) delete grouped[group];
      }
    }
    if (Object.keys(grouped).length === 0) {
      this.groupsContainer.textContent = 'No matching parameters.';
      return;
    }
    const groupOrder = [
      'Movement',
      'Decision-Making',
      'Obstacle Avoidance',
      'Health',
      'Nest Behavior',
      'Food Economy',
      'Digging',
      'Pheromone',
      'Queen',
      'Population',
    ];

    const orderedGroups = [
      ...groupOrder.filter(group => grouped[group]),
      ...Object.keys(grouped).filter(group => !groupOrder.includes(group)),
    ];

    orderedGroups.forEach(group => {

      const isOpen = Boolean(query) || this.expandedGroups.has(group);
      const groupDiv = document.createElement('div');
      groupDiv.className = 'parameter-group';

      const header = document.createElement('button');
      header.type = 'button';
      header.className = 'group-header';
      header.setAttribute('aria-expanded', String(isOpen));
      header.addEventListener('click', () => this.toggleGroup(group));
      header.disabled = Boolean(query);

      const arrow = document.createElement('span');
      arrow.className = 'expand-arrow';
      arrow.textContent = '▸';
      arrow.setAttribute('aria-hidden', 'true');

      const title = document.createElement('span');
      title.className = 'group-title';
      title.textContent = group;

      header.appendChild(arrow);
      header.appendChild(title);
      groupDiv.appendChild(header);

      if (isOpen) {
        const content = document.createElement('div');
        content.className = 'group-content';

        grouped[group].forEach(param => {
          content.appendChild(this.renderParameter(param));
        });

        groupDiv.appendChild(content);
      }

      this.groupsContainer.appendChild(groupDiv);
    });
  }

  renderParameter(param) {
    const paramDiv = document.createElement('div');
    paramDiv.className = 'parameter-item';

    // Label with help icon
    const labelContainer = document.createElement('div');
    labelContainer.className = 'param-label-container';

    const label = document.createElement('label');
    label.className = 'param-label';
    label.textContent = param.label;
    label.htmlFor = `param-${param.key}-number`;

    // Add help icon if description exists
    if (param.description) {
      const helpIcon = document.createElement('span');
      helpIcon.className = 'param-help-icon';
      helpIcon.textContent = '?';
      helpIcon.title = param.description;
      helpIcon.tabIndex = 0;
      helpIcon.setAttribute('aria-label', param.description);
      labelContainer.appendChild(label);
      labelContainer.appendChild(helpIcon);
    } else {
      labelContainer.appendChild(label);
    }

    const inputContainer = document.createElement('div');
    inputContainer.className = 'param-input-container';

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.id = `param-${param.key}-range`;
    slider.min = param.min;
    slider.max = param.max;
    slider.step = param.step;
    slider.value = this.state.config[param.key] ?? param.min;
    slider.className = 'param-slider';
    slider.setAttribute('aria-label', param.label);

    const input = document.createElement('input');
    input.type = 'number';
    input.id = `param-${param.key}-number`;
    input.min = param.min;
    input.max = param.max;
    input.step = param.step;
    input.value = this.state.config[param.key] ?? param.min;
    input.className = 'param-input';

    const updateValue = value => {
      const rawValue = String(value).trim();
      const numVal = rawValue === '' ? NaN : Number(rawValue);
      if (!Number.isFinite(numVal)) {
        const currentValue = Number.isFinite(this.state.config[param.key])
          ? this.state.config[param.key]
          : param.min;
        slider.value = currentValue;
        input.value = currentValue;
        return;
      }

      const clamped = Math.max(param.min, Math.min(param.max, numVal));
      this.state.config[param.key] = clamped;
      slider.value = clamped;
      input.value = clamped;
      if (this.onConfigChange) {
        this.onConfigChange();
      }
    };

    slider.addEventListener('input', e => updateValue(e.target.value));
    input.addEventListener('input', e => updateValue(e.target.value));
    input.addEventListener('blur', e => updateValue(e.target.value));

    inputContainer.appendChild(slider);
    inputContainer.appendChild(input);

    paramDiv.appendChild(labelContainer);
    paramDiv.appendChild(inputContainer);

    return paramDiv;
  }

  toggleGroup(groupName) {
    if (this.expandedGroups.has(groupName)) {
      this.expandedGroups.delete(groupName);
    } else {
      this.expandedGroups.add(groupName);
    }
    this.render();
  }

  showSavePresetDialog() {
    const name = prompt('Preset name:');
    if (name && name.trim()) {
      this.presetManager.savePreset(name.trim(), this.state.config);
      this.render();
    }
  }

  loadPreset(name) {
    const config = this.presetManager.loadPreset(name);
    if (config) {
      // Only update the parameters we have definitions for
      Object.keys(config).forEach(key => {
        if (parameterDefinitions[key]) {
          this.state.config[key] = config[key];
        }
      });
      if (this.onConfigChange) {
        this.onConfigChange();
      }
      // Re-render to update all sliders and inputs
      this.render();
    }
  }

  resetToDefaults() {
    // The Reset button asks for a second click (like RESET in the palette),
    // so no blocking confirm() dialog here.
    Object.keys(this.defaults).forEach(key => {
      if (key in this.state.config) {
        this.state.config[key] = this.defaults[key];
      }
    });
    if (this.onConfigChange) {
      this.onConfigChange();
    }
    // Re-render to update all sliders and inputs
    this.render();
  }

  initializeExpandedGroups() {
    // Initial expand of first groups for better UX. This must run before the
    // first render so the initial DOM matches the default expanded state.
    if (this.expandedGroups.size === 0) {
      this.expandedGroups.add('Movement');
      this.expandedGroups.add('Decision-Making');
    }
  }
}

function sectionTitle(text, hint) {
  const title = document.createElement('div');
  title.className = 'section-title';
  title.textContent = text;
  if (hint) {
    const span = document.createElement('span');
    span.textContent = hint;
    title.appendChild(span);
  }
  return title;
}
