// Copyright 2027 The Manganese Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

// The settings, and the choice of a relay at the first start.

import { Refused, Wisp } from './wisp.js';

const $ = (id) => document.getElementById(id);
const RELAY = 'manganese:relay';
// Mercury Workshop's, who wrote Wisp, for those with none of their own.
const PUBLIC = { url: 'wss://wisp.mercurywork.shop/', user: '', password: '' };

// The error that a relay, { url, user, password }, gives, or null.
async function relayProblem(relay) {
  const wisp = new Wisp(relay);
  try {
    await wisp.ready();
    return null;
  } catch (error) {
    return error instanceof Refused ? error
        : new Error('No Wisp relay answered at that address.');
  } finally {
    wisp.close();
  }
}

function savedRelay() {
  try {
    return JSON.parse(localStorage.getItem(RELAY));
  } catch {
    return null;
  }
}

const sameRelay = (a, b) => ['url', 'user', 'password']
    .every((key) => (a?.[key] ?? '') === (b?.[key] ?? ''));

// A row of choices, [value, label], of which one is on.
function segments(element, choices, onchange = () => {}) {
  element.style.setProperty('--count', choices.length);
  const inputs = choices.map(([value, text], i) => {
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = element.id;
    input.onchange = () => {
      element.style.setProperty('--at', i);
      onchange(value);
    };
    const label = document.createElement('label');
    label.append(input, text);
    element.append(label);
    return input;
  });
  return {
    get value() { return choices[inputs.findIndex((one) => one.checked)]?.[0]; },
    set value(value) {
      const i = choices.findIndex(([one]) => one === value);
      element.classList.toggle('none', i < 0);
      inputs.forEach((input, j) => { input.checked = i === j; });
      element.style.setProperty('--at', Math.max(i, 0));
      onchange(value);
    },
  };
}

// The parts of the settings, one of them shown. Returns what shows another.
function createParts(list) {
  const all = [...list.querySelectorAll('[role=tab]')];
  const show = (tab) => {
    for (const one of all) {
      one.setAttribute('aria-selected', one === tab);
      one.tabIndex = one === tab ? 0 : -1;
      $(one.getAttribute('aria-controls')).hidden = one !== tab;
    }
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  for (const tab of all) tab.onclick = () => show(tab);
  list.onkeydown = (e) => {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const at = all.indexOf(document.activeElement);
    const next = all[(at + by + all.length) % all.length];
    show(next);
    next.focus();
  };
  show(all[0]);
  return (name) => show($(`tab-${name}`));
}

// Nothing changes before Save. `restart` loads the app again.
export function createSettings({ isStatic, token, scale, setScale, compositor,
                                 setCompositor, compositorThread,
                                 setCompositorThread, translated, setTranslated,
                                 sleepTabs, setSleepTabs,
                                 userAgent, setUserAgent,
                                 clearCookies, restart }) {
  const dialog = $('settings');
  // The relay that served this page is the one it uses. A static copy of the
  // page (tools/build_site.sh) has none, so its user picks one.
  const own = new URL(token ? `wisp/${token}/` : 'wisp/', location.href).href
      .replace(/^http/, 'ws');
  let relay = savedRelay();
  if (!isStatic && relay?.url !== own) relay = { url: own };
  const showPart = createParts($('settings-tabs'));
  let waiting = null;  // Takes the relay, while the engine has yet to start.

  const full = devicePixelRatio;
  const scales = full > 1.5 ? [[1, 'Fast'], [1.5, 'Balanced'], [full, 'Sharp']]
      : [[1, 'Fast'], [full, 'Sharp']];
  $('scale-row').hidden = full <= 1;
  const resolution = segments($('scale'), scales);
  const kind = segments($('relay-kind'), [['public', 'Public'], ['own', 'My own']],
                        (value) => {
    $('relay-public').hidden = value !== 'public';
    $('relay-own').hidden = $('relay-own').disabled = value !== 'own';
    $('relay-problem').textContent = '';
  });
  $('relay-kind').hidden = !isStatic;
  $('relay-row').hidden = !isStatic;
  $('relay-origin').textContent = location.origin;

  function open({ show, problem } = {}) {
    const isPublic = relay?.url === PUBLIC.url;
    resolution.value = scale;
    $('compositor').checked = compositor;
    $('translated').checked = translated;
    $('compositor-thread').checked = compositorThread;
    $('sleep-tabs').checked = sleepTabs;
    $('user-agent').value = userAgent;
    $('relay-url').value = isPublic ? '' : relay?.url ?? '';
    $('relay-user').value = relay?.user ?? '';
    $('relay-password').value = relay?.password ?? '';
    kind.value = show ?? (isPublic ? 'public' : 'own');
    $('relay-problem').textContent = problem ?? '';
    $('settings-save').disabled = false;
    resetClear();
    $('cookies-state').textContent = 'Keep you signed in to sites';
    // Of the relay there is something to say, or to ask.
    if (show || problem) showPart('connection');
    dialog.showModal();
  }

  function typedRelay() {
    if (kind.value === 'public') return PUBLIC;
    let url = $('relay-url').value.trim().replace(/^http/i, 'ws');
    if (!url) return null;
    if (!/^wss?:/i.test(url)) url = `wss://${url}`;
    return { url: url.replace(/\/?$/, '/'),  // Wisp addresses end in one.
             user: $('relay-user').value, password: $('relay-password').value };
  }

  function use(chosen) {
    relay = chosen;
    localStorage.setItem(RELAY, JSON.stringify(relay));
  }

  $('settings-form').onsubmit = async (event) => {
    event.preventDefault();
    const problem = $('relay-problem');
    const chosen = $('relay-row').hidden ? relay : typedRelay();
    if (!chosen) {
      showPart('connection');
      problem.textContent = 'Enter the address of your relay.';
      $('relay-url').focus();
      return;
    }
    const changed = !sameRelay(chosen, relay);
    if (changed || waiting) {
      showPart('connection');
      problem.textContent = 'Checking the relay…';
      $('settings-save').disabled = true;
      const error = await relayProblem(chosen);
      $('settings-save').disabled = false;
      if (!dialog.open) return;  // Cancelled meanwhile.
      problem.textContent = error?.message ?? '';
      if (error) return;
      use(chosen);
    }
    if (resolution.value && resolution.value !== scale) {
      scale = resolution.value;
      setScale(scale);
    }
    let switched = $('compositor').checked !== compositor;
    if (switched) {
      compositor = !compositor;
      setCompositor(compositor);
    }
    if ($('translated').checked !== translated) {
      switched = true;
      translated = !translated;
      setTranslated(translated);
    }
    if ($('compositor-thread').checked !== compositorThread) {
      compositorThread = !compositorThread;
      setCompositorThread(compositorThread);
      switched = true;
    }
    if ($('sleep-tabs').checked !== sleepTabs) {
      sleepTabs = !sleepTabs;
      setSleepTabs(sleepTabs);
    }
    // It becomes a header, so only what may be in one.
    const agent = $('user-agent').value.replace(/[^ -~]/g, '').trim();
    if (agent !== userAgent) {
      switched = true;
      userAgent = agent;
      setUserAgent(userAgent);
    }
    const starting = waiting;
    dialog.close();
    // Before the engine has started too: what starts it has read the setting.
    if (switched) restart();
    else if (starting) starting(relay);
    else if (changed) restart();
  };
  // The second tap does it, at once: there is no taking it back.
  const clear = $('clear-cookies');
  const resetClear = () => {
    delete clear.dataset.sure;
    clear.textContent = 'Clear';
  };
  clear.onclick = () => {
    if (!clear.dataset.sure) {
      clear.dataset.sure = 'yes';
      clear.textContent = 'Tap again to clear';
      return;
    }
    resetClear();
    $('cookies-state').textContent = clearCookies()
        ? 'Cleared for all sites' : 'Not cleared: the engine has not started';
  };
  clear.onblur = resetClear;
  $('settings-cancel').onclick = () => dialog.close();

  // Resolves once there is a relay to try, even one that did not answer: it may
  // yet, and the start page needs none.
  function afterSettings(options) {
    return new Promise((resolve) => {
      waiting = resolve;
      dialog.addEventListener('close', () => resolve(relay), { once: true });
      open(options);
    }).finally(() => { waiting = null; });
  }

  function welcome() {
    $('welcome').hidden = false;
    return new Promise((resolve) => {
      waiting = resolve;
      $('welcome-own').onclick = () => {
        $('welcome-problem').textContent = '';
        open({ show: 'own' });
      };
      $('welcome-public').onclick = async () => {
        $('welcome-problem').textContent = 'Connecting…';
        $('welcome-public').disabled = true;
        const error = await relayProblem(PUBLIC);
        $('welcome-public').disabled = false;
        $('welcome-problem').textContent = error
            ? 'The public relay did not answer. Try again later, or use your own.' : '';
        if (error) return;
        use(PUBLIC);
        resolve(PUBLIC);
      };
    }).finally(() => {
      waiting = null;
      $('welcome').hidden = true;
    });
  }

  return {
    open,
    async findRelay() {
      if (!relay) return welcome();
      const problem = await relayProblem(relay);
      if (isStatic ? !problem : !problem?.login) return relay;
      $('relay-row').hidden = false;
      return afterSettings({ problem: problem.message });
    },
  };
}
