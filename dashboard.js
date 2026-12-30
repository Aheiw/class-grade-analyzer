let scoreRange = null;
let subjectView = "radar";
const byId = id => document.getElementById(id);
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;

function shortExam(title) {
  return cleanExamTitle(title).replace(/\s*[(（][\d-]+班[)）]$/, "");
}

function goToTab(tab) {
  closeSearch();
  activeTab = tab;
  renderAll();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function openStudent(rowIndex) {
  if (!getStudentByRowIndex(rowIndex)) return;
  primaryIdx = rowIndex;
  if (compareIdx === primaryIdx) compareIdx = null;
  personalSubTab = "summary";
  goToTab("personal");
}

const classSessionKey = "grade_analyzer_class_v1";
const classDialog = byId("classDialog");
let classRoster = null;

function readClassSession() {
  try { return JSON.parse(sessionStorage.getItem(classSessionKey)); }
  catch { return null; }
}

function saveClassSession() {
  try {
    if (classRoster) {
      sessionStorage.setItem(classSessionKey, JSON.stringify({ code: classRoster.code, anonymize }));
    } else {
      sessionStorage.removeItem(classSessionKey);
    }
  } catch {
    // Browsers that block storage can still display names until refresh.
  }
}

function decodeBytes(value) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function unlockClassCode(password, envelope) {
  if (!envelope) throw new Error("密码解锁暂不可用，请刷新页面后重试。");
  const material = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: decodeBytes(envelope.salt), iterations: envelope.iterations, hash: "SHA-256" },
    material, { name: "AES-GCM", length: 256 }, false, ["decrypt"]
  );
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: decodeBytes(envelope.iv) }, key, decodeBytes(envelope.ciphertext)
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error("班级密码错误，请重新输入。");
  }
}

async function decryptRoster(input, signal) {
  const value = input.trim();
  const isPassword = /^\d+$/.test(value);
  const linkCode = value.split("#class=").at(-1);
  // A 16-byte base64url code has only two significant bits in its last character.
  if (!isPassword && !/^[\w-]{21}[AQgw]$/.test(linkCode)) {
    throw new Error("请输入班级密码，或粘贴完整的班级链接或班级码。");
  }
  if (!window.crypto?.subtle || location.protocol === "file:") {
    throw new Error("请用浏览器打开班级成绩网站后再试。");
  }
  let data;
  try {
    const response = await fetch("./class-roster.json", { cache: "no-cache", signal });
    if (!response.ok) throw new Error();
    data = await response.json();
  } catch {
    throw new Error("名单加载失败，请检查网络后重试。");
  }
  // Both entry points use the same roster key. Only that key can enter session storage.
  const code = isPassword ? await unlockClassCode(value, data.password) : linkCode;
  try {
    const raw = decodeBytes(code.replace(/-/g, "+").replace(/_/g, "/"));
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decodeBytes(data.iv) }, key, decodeBytes(data.ciphertext));
    const names = JSON.parse(new TextDecoder().decode(plain));
    if (RAW_STUDENTS.some(([id]) => !/^\p{Script=Han}{2,5}$/u.test(names[id]))) throw new Error();
    return { code, names };
  } catch {
    throw new Error("班级码与名单不匹配，请重新复制班级链接。");
  }
}

async function restoreClassRoster() {
  const fragment = location.hash;
  const fromLink = fragment.startsWith("#class=");
  if (fromLink || fragment.startsWith("#view=")) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  const session = fromLink ? { code: fragment } : readClassSession();
  if (!session?.code) return;
  try {
    classRoster = await decryptRoster(session.code, AbortSignal.timeout?.(12000));
    anonymize = session.anonymize === true;
  } catch (error) {
    anonymize = true;
    return error.message;
  } finally {
    saveClassSession();
  }
}

// A cached history entry may predate logout or a switch to anonymous mode.
window.addEventListener("pageshow", event => {
  if (!event.persisted || !classRoster) return;
  const session = readClassSession();
  if (session?.code !== classRoster.code || session.anonymize !== anonymize) location.reload();
});

// Opening another class link in the current tab may only change its fragment.
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#class=")) location.reload();
});

function studentColumn(anonymousLabel = "匿名标识") {
  if (anonymize) return anonymousLabel;
  return classRoster ? "姓名" : "学生代号";
}

function renderNameControls() {
  const namesBtn = byId("btnClassNames");
  namesBtn.textContent = classRoster ? "退出实名" : "密码解锁";
  namesBtn.setAttribute("aria-haspopup", classRoster ? "false" : "dialog");
  const anonBtn = byId("btnToggleAnon");
  anonBtn.classList.toggle("anon-on", anonymize);
  anonBtn.setAttribute("aria-pressed", String(anonymize));
  const label = classRoster ? "姓名" : "代号";
  anonBtn.title = anonymize ? `关闭匿名模式，显示${label}` : `隐藏${label}，按班排显示`;
  const fields = anonymize ? "总分或班排" : `${label}、总分或班排`;
  finder.placeholder = anonymize ? "搜总分或班排" : `${label}/总分/班排`;
  finder.setAttribute("aria-label", "搜索" + fields);
  byId("rosterSearch").placeholder = `按${fields}筛选`;
}

function updateIdentity(roster, anonymous) {
  // Only the active view is rendered below. Clear names from previously visited tabs too.
  if (classRoster && anonymous) {
    const names = new RegExp(Object.values(classRoster.names).join("|"), "gu");
    byId("zChartBox").replaceChildren(); // Includes the name in the SVG's accessible label.
    const text = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    while (text.nextNode()) {
      const node = text.currentNode;
      if (node.data.search(names) !== -1) node.data = node.data.replace(names, "");
    }
  }
  classRoster = roster;
  anonymize = anonymous;
  saveClassSession();
  if (!roster) savePrefs();
  closeSearch();
  byId("rosterSearch").value = "";
  byId("toast").classList.remove("show");
  byId("toastMsg").textContent = "";
  byId("pngModal").classList.remove("open");
  byId("pngPreviewImg").removeAttribute("src");
  byId("pngDownloadLink").removeAttribute("href");
  byId("pngDownloadLink").removeAttribute("download");
  document.querySelectorAll(".chart-tip").forEach(tip => {
    tip.replaceChildren();
    hideTip(tip);
  });
  renderAll();
}

function openClassDialog(error = "") {
  byId("classError").textContent = error;
  classDialog.showModal();
}

let pendingUnlock;
function resetClassForm() {
  pendingUnlock?.abort();
  pendingUnlock = null;
  byId("unlockClass").disabled = false;
  byId("unlockClass").textContent = "解锁姓名";
  byId("classCode").disabled = false;
}

byId("btnToggleAnon").onclick = () => updateIdentity(classRoster, !anonymize);
byId("btnClassNames").onclick = () => {
  if (classRoster) updateIdentity(null, true);
  else openClassDialog();
};
byId("cancelClass").onclick = () => classDialog.close();
classDialog.onclose = () => {
  resetClassForm();
  byId("classCode").value = "";
  byId("classError").textContent = "";
};
byId("classForm").onsubmit = async event => {
  event.preventDefault();
  const submit = byId("unlockClass");
  const field = byId("classCode");
  if (pendingUnlock) return;
  const request = new AbortController();
  pendingUnlock = request;
  const timeout = setTimeout(() => request.abort(), 12000);
  submit.disabled = field.disabled = true;
  submit.textContent = "正在验证…";
  byId("classError").textContent = "";
  let roster;
  try {
    roster = await decryptRoster(field.value, request.signal);
  } catch (error) {
    if (pendingUnlock !== request || !classDialog.open) return;
    byId("classError").textContent = error.message;
    resetClassForm();
    field.select();
    return;
  } finally {
    clearTimeout(timeout);
  }
  if (pendingUnlock !== request || !classDialog.open) return;
  classDialog.close();
  updateIdentity(roster, false);
};

function studentMatches(s, query) {
  if (!query) return true;
  const text = query.replace(/\s/g, "");
  if (!anonymize && classRoster?.names[s.code]?.includes(text)) return true;
  if (!anonymize && s.code.startsWith(text.toUpperCase())) return true;
  if (s.anonLabel === text) return true;
  const rank = text.match(/^(?:班级第?|班排|第|#)?(\d+)名?$/);
  if (rank && getClassRank(s) === Number(rank[1])) return true;
  const score = text.match(/^(?:总分)?(\d+(?:\.\d+)?)分?$/);
  return Boolean(score && (Number(score[1]) === s.tf || Number(score[1]) === Number(fmtNum(s.tf))));
}

const finder = byId("studentSearch");
const results = byId("quickResults");
function closeSearch() {
  results.classList.add("hidden");
  results.replaceChildren();
  finder.value = "";
  finder.setAttribute("aria-expanded", "false");
}

function showMatches() {
  const query = finder.value.trim().toLowerCase();
  const matches = getActiveStudents().filter(s => studentMatches(s, query)).sort(compareStudentsForRank);
  const hint = classRoster
    ? (anonymize ? "关闭匿名模式即可按姓名搜索" : "可以输入姓名中的任意一个字")
    : "点「密码解锁」，输入班级密码后即可按姓名搜索";
  const buttons = matches.map(s => {
    const detail = query && matches.length > 1
      ? `<small>语文 ${fmtNum(s.scores.yw)} · 数学 ${fmtNum(s.scores.sx)} · 英语 ${fmtNum(s.scores.yy)}</small>` : "";
    return `<button data-found="${s.rowIndex}">
      <strong>${escHtml(dName(s))}</strong><span>${anonymize ? "" : `班排 ${getClassRank(s)} · `}${fmtNum(s.tf)} 分</span>
      ${detail}
    </button>`;
  }).join("");
  results.innerHTML = (!query || !buttons ? `<p>${hint}</p>` : "") + (buttons || `<p>没有匹配的学生</p>`);
  results.classList.remove("hidden");
  finder.setAttribute("aria-expanded", "true");
}

finder.addEventListener("input", showMatches);
finder.addEventListener("focus", showMatches);
finder.addEventListener("click", showMatches);
results.addEventListener("click", e => {
  const button = e.target.closest("[data-found]");
  if (button) {
    openStudent(Number(button.dataset.found));
    byId("primarySelect").focus({ preventScroll: true });
  }
});
const quickFind = finder.closest(".quick-find");
quickFind.addEventListener("keydown", e => {
  if (e.isComposing) return;
  if (e.key === "Escape") {
    finder.focus();
    closeSearch();
  } else if (e.key === "Enter" && e.target === finder) {
    e.preventDefault();
    results.querySelector("button")?.click();
  } else if (["ArrowUp", "ArrowDown"].includes(e.key)) {
    e.preventDefault();
    if (results.classList.contains("hidden")) showMatches();
    const buttons = [...results.querySelectorAll("button")];
    const pos = buttons.indexOf(e.target);
    (buttons[pos + (e.key === "ArrowDown" ? 1 : -1)] || finder).focus();
  }
});
quickFind.addEventListener("focusout", e => {
  if (!quickFind.contains(e.relatedTarget)) closeSearch();
});
document.addEventListener("pointerdown", e => {
  if (!quickFind.contains(e.target) && !results.classList.contains("hidden")) closeSearch();
});
byId("navToggle").addEventListener("click", e => {
  const collapsed = document.body.classList.toggle("compact");
  e.currentTarget.title = collapsed ? "展开侧栏" : "收起侧栏";
  e.currentTarget.setAttribute("aria-label", e.currentTarget.title);
});
byId("btnReview").addEventListener("click", () => openReview(getViewContext()));

function previousExam() {
  const current = examCatalog.find(ex => ex.id === currentExamId);
  return current && getScopedExams().filter(ex => ex.date && byExamDate(ex, current) < 0).at(-1);
}

function metricValues(list) {
  const values = list.map(s => s.tf).filter(Number.isFinite).sort((a, b) => b - a);
  const stats = calcStatList(values);
  return [stats.mean, stats.max, stats.median, values[Math.ceil(values.length / 5) - 1]];
}

function sparkline(values, index) {
  if (values.length < 2 || !values.every(Number.isFinite)) return "";
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const points = values.map((v, i) => [4 + i * 84 / (values.length - 1), span ? 33 - 26 * (v - min) / span : 20]);
  const path = points.map(pair => pair.join(",")).join(" L");
  const [x, y] = points.at(-1);
  return `<svg class="spark" viewBox="0 0 92 44" aria-hidden="true">
    <defs><linearGradient id="shade${index}" x2="0" y2="1">
      <stop stop-color="currentColor" stop-opacity=".21"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
    </linearGradient></defs>
    <path d="M${path} V44 H4Z" fill="url(#shade${index})"/>
    <path d="M${path}" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="2"/>
    <circle cx="${x}" cy="${y}" r="3" stroke="white" fill="currentColor"/>
  </svg>`;
}

function renderMetrics(list, prev) {
  const history = getScopedExams().filter(ex => prev && ex.date && byExamDate(ex, prev) <= 0 && ex.dataset);
  const series = history.map(ex => metricValues(trendStudents(ex.dataset)));
  drawMetrics(metricValues(list), history, series, prev);
}

function drawMetrics(values, history, series, prev) {
  const prior = prev?.id === history.at(-1)?.id ? series.at(-1) : null;
  const labels = ["班级平均分", "最高分", "中位数", "前 20% 分数线"];
  byId("metrics").innerHTML = labels.map((label, i) => {
    const value = i ? fmtNum(values[i]) : values[i].toFixed(1);
    const delta = prior ? Number((values[i] - prior[i]).toFixed(1)) : null;
    const direction = delta > 0 ? "up" : delta < 0 ? "down" : "";
    const trend = delta === 0 ? "持平" : `${icon(delta > 0 ? "ArrowUpRight" : "ArrowDownRight")}${fmtNum(Math.abs(delta))}`;
    const detail = prior ? `较上场 <b class="${direction}">${trend}</b>` :
      prev ? (prev.loadFailed ? "上场数据缺失" : "正在加载上场成绩") : "当前范围首场";
    const historyText = history.map((ex, n) => `${ex.date}：${fmtNum(series[n][i])}`).join("\n");
    return `<div class="metric" title="${historyText ? escHtml(historyText) + "\n" : ""}本场：${value}">
      <div>${label}</div><strong>${value}<small>分</small></strong>
      <div class="metric-change">${detail}</div>
      ${prior ? sparkline([...series.map(row => row[i]), values[i]], i) : ""}
    </div>`;
  }).join("");
}

function showRoster(range) {
  scoreRange = range;
  byId("rosterSearch").value = "";
  sortState = { key: "tf", dir: "desc" };
  goToTab("roster");
  byId("rosterTable").parentElement.scrollLeft = 0;
}

function renderHistogram({ list, stats: { tf } }) {
  const width = Number(byId("binSize").value);
  const start = Math.floor(tf.min / width) * width;
  const bins = Array.from({ length: Math.floor((tf.max - start) / width) + 1 }, (_, i) =>
    ({ lo: start + i * width, hi: start + (i + 1) * width, count: 0 }));
  list.forEach(s => {
    if (Number.isFinite(s.tf)) bins[Math.floor((s.tf - start) / width)].count++;
  });
  const peak = bins.reduce((best, b) => b.count > best.count ? b : best);
  const step = Math.ceil(peak.count / 4) || 1;
  const meanX = (tf.mean - start) / (width * bins.length) * 100;
  byId("histLegend").innerHTML = `<span>人数</span><span class="mean-key">平均分 ${tf.mean.toFixed(1)}</span>`;
  const chart = byId("histogram");
  chart.innerHTML = `<div class="plot" style="min-width:${bins.length * 18}px">
    ${[0, 1, 2, 3, 4].map(n => `<div class="grid-line" style="bottom:${n * 25}%"><span>${n * step}</span></div>`).join("")}
    ${bins.map(b => {
      const label = `${b.lo} ≤ 总分 < ${b.hi} · ${b.count} 人`;
      return `<button type="button" class="bin${b.count === peak.count ? " peak" : ""}" data-lo="${b.lo}"
        aria-label="${escHtml(label)}" title="${escHtml(label)}" ${b.count ? "" : "disabled"}>
        <span style="height:${b.count / (step * 4) * 100}%"><b>${b.count || ""}</b></span>
        <small>${b.lo}</small></button>`;
    }).join("")}
    <small class="end-tick">${bins.at(-1).hi}</small>
    <i class="mean-line" style="left:${meanX}%"></i>
  </div>`;
  chart.querySelectorAll(".bin").forEach((button, i) => {
    button.onclick = () => showRoster({ lo: bins[i].lo, hi: bins[i].hi });
  });
  fitHistogramTicks();
  byId("histNote").innerHTML = `${icon("ChartNoAxesCombined")}<span><strong>${peak.lo} 至 ${peak.hi} 分</strong>最集中，
    共 <strong>${peak.count} 人</strong>，占全班 ${(peak.count / tf.count * 100).toFixed(1)}%</span>`;
}

function fitHistogramTicks() {
  const plot = byId("histogram").firstElementChild;
  if (!plot?.clientWidth) return;
  const ticks = plot.querySelectorAll(".bin small");
  const stride = Math.ceil(ticks.length * 34 / plot.clientWidth);
  ticks.forEach((tick, i) => { tick.hidden = i % stride !== 0 || ticks.length - i < stride; });
}
new ResizeObserver(fitHistogramTicks).observe(byId("histogram"));

function renderSubjects({ list, activeSubjects, stats }) {
  const top = list.slice().sort(compareStudentsForRank).slice(0, Math.ceil(list.length / 5));
  const rows = activeSubjects.filter(sub => sub.full && stats[sub.id].count &&
    !(sub.isScaled && stats[sub.rawId]?.count)).map(sub => ({
      name: sub.label.replace(/[(（].*$/, ""),
      rate: stats[sub.id].mean / sub.full * 100,
      high: calcStatList(top.map(s => s.scores[sub.id])).mean / sub.full * 100
    }));
  drawSubjects(rows);
}

function drawSubjects(subjects) {
  const rows = subjects.map(r => ({ ...r, name: escHtml(r.name) }));
  const graph = byId("subjectGraph");
  document.querySelectorAll("[data-graph]").forEach(b => {
    b.classList.toggle("active", b.dataset.graph === subjectView);
    b.setAttribute("aria-pressed", String(b.dataset.graph === subjectView));
  });
  byId("subjectLegend").innerHTML = `<span>班级平均</span><span class="high-key">总分前 20% 均值</span>`;
  const desc = r => `${r.name}：班级 ${r.rate.toFixed(1)}%，前 20% ${r.high.toFixed(1)}%`;
  if (subjectView === "bars" || rows.length < 3) {
    graph.innerHTML = `<div class="subject-bars">${rows.map(r => `<div title="${desc(r)}">
      ${r.name}<div><i style="width:${r.rate}%"></i><i style="width:${r.high}%"></i></div>
      <b>${r.rate.toFixed(1)}%</b><b>${r.high.toFixed(1)}%</b></div>`).join("")}</div>`;
  } else {
    const xy = (i, rate) => {
      const angle = 2 * Math.PI * i / rows.length;
      return [175 + Math.sin(angle) * .91 * rate, 122 - Math.cos(angle) * .91 * rate];
    };
    const polygon = key => rows.map((r, i) => xy(i, r[key] ?? key).join(",")).join(" ");
    graph.innerHTML = `<svg viewBox="0 0 350 244" role="img" aria-label="${rows.map(desc).join("；")}">
      ${[100,80,60,40,20].map(n => `<polygon points="${polygon(n)}" fill="${n % 40 ? "#f6f9f9" : "#fff"}" stroke="#dce5e7"/>`).join("")}
      ${rows.map((r, i) => `<path d="M175,122 L${xy(i, 100)}" stroke="#dce5e7"/>`).join("")}
      ${["high","rate"].map(key => `<g class="radar-${key}">
        <polygon points="${polygon(key)}" stroke="currentColor" stroke-width="2.2" fill="currentColor" fill-opacity=".14"/>
        ${rows.map((r, i) => {
          const [x,y] = xy(i,r[key]);
          return `<circle cx="${x}" cy="${y}" r="3.4" fill="currentColor" stroke="white"><title>${desc(r)}</title></circle>`;
        }).join("")}</g>`).join("")}
      ${rows.map((r, i) => {
        const [x,y] = xy(i, 120);
        const anchor = Math.abs(x - 175) < 1 ? "middle" : x < 175 ? "end" : "start";
        return `<text x="${x}" y="${y + 4}" text-anchor="${anchor}">${r.name} <tspan>${r.rate.toFixed(1)}%</tspan><title>${desc(r)}</title></text>`;
      }).join("")}
    </svg>`;
  }
  const sorted = rows.sort((a, b) => b.rate - a.rate);
  byId("subjectNote").innerHTML = sorted.length ? `${icon("Lightbulb")}<span>按原始分计，<strong>${sorted[0].name}</strong>得分率最高，
    <strong>${sorted.at(-1).name}</strong>最低</span>` : "暂无分科成绩";
}

function renderBoards(ctx, prev) {
  const shift = prev?.dataset ? computeExamRankShift(prev.dataset, dataset) : null;
  const line = byId("comparisonLine");
  const label = shift ? `对比 ${shortDate(prev).replace("-", ".")} ${shortExam(prev.title)} · ${shift.rankBasisLabel} · ${shift.allRows.length} 人可比` :
    prev ? "上场成绩" : "当前范围内没有更早的考试";
  renderLoadNote(line, prev ? [prev] : [], label);
  const name = s => `<button class="name-btn" data-spot-pick="${s.rowIndex}">${escHtml(dName(s))}</button>`;
  const table = rows => `<table><tbody>${rows.join("")}</tbody></table>`;
  const leaders = ctx.list.slice().sort(compareStudentsForRank).slice(0, 5);
  byId("homeTop5Grid").innerHTML = table(leaders.map(s =>
    `<tr><td><span class="place">${getClassRank(s)}</span></td><td>${name(s)}</td><td>${s.tfs == null ? "" : "校排 " + s.tfs}</td><td>${fmtNum(s.tf)} 分</td></tr>`));
  function movement(kind, rows, expanded) {
    const button = byId(`btnToggleHome${kind}All`);
    button.hidden = rows.length <= 3;
    button.setAttribute("aria-expanded", String(expanded));
    button.innerHTML = expanded ? `收起${icon("ChevronUp")}` : `全部 ${rows.length}${icon("ChevronDown")}`;
    const preview = byId(`home${kind}Top3`);
    const full = byId(`home${kind}AllBox`);
    const entries = rows.slice(0, expanded ? rows.length : 3).map((r, i) =>
      `<tr><td><span class="star-place">${i + 1}</span></td>
       <td class="star-student">
         <div>${name(r.s)}${r.grp ? `<small>${escHtml(r.grp.name)}</small>` : ""}</div>
         <div>${shift.rankPrefix}${r.firstRank} ${icon("ArrowRight")} ${shift.rankPrefix}${r.lastRank} · 本场 ${fmtNum(r.lastTf)} 分</div>
       </td>
       <td>${icon(kind === "Up" ? "ArrowUp" : "ArrowDown")}${Math.abs(r.rankGain)} 名</td></tr>`);
    const empty = shift ? "暂无名次变化" : prev && !prev.loadFailed ? "成绩加载中" : "暂无可比成绩";
    preview.innerHTML = entries.length ? table(entries.slice(0, 3)) : `<p class="empty-board">${empty}</p>`;
    full.innerHTML = expanded && entries.length > 3 ? table(entries.slice(3)) : "";
    button.onclick = () => {
      if (kind === "Up") homeUpExpanded = !expanded;
      else homeDownExpanded = !expanded;
      movement(kind, rows, !expanded);
    };
  }
  movement("Up", shift?.improved ?? [], homeUpExpanded);
  movement("Down", shift?.regressed ?? [], homeDownExpanded);
}

function renderHomeSpotlight(ctx) {
  const prev = previousExam();
  renderMetrics(ctx.list, prev);
  renderHistogram(ctx);
  renderSubjects(ctx);
  renderBoards(ctx, prev);
}

byId("homeSpotlightSec").addEventListener("click", e => {
  const target = e.target.closest("tr")?.querySelector("[data-spot-pick]");
  if (target) openStudent(Number(target.dataset.spotPick));
});
byId("clearRange").onclick = () => {
  scoreRange = null;
  renderRosterTable(getViewContext());
};
byId("allStudents").onclick = () => showRoster(null);
byId("binSize").onchange = () => renderHistogram(getViewContext());
document.querySelectorAll("[data-graph]").forEach(button => {
  button.onclick = () => {
    subjectView = button.dataset.graph;
    renderSubjects(getViewContext());
  };
});
