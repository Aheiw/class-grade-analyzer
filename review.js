(() => {
  const templates = { class: "班级讲评", personal: "个人复盘", week: "一周练习" };
  const prompts = {
    yw: "把材料中的依据和答案里的得分点一一对应。",
    sx: "圈出题设限制，写出第一步为什么这样列式，再检验结果。",
    yy: "标出决定答案的原文或语法依据，再写出一个容易混淆的表达。",
    wl: "画出过程示意图，标明已知量、方向和单位，再列式。",
    hxr: "标出反应条件和参与反应的微粒，检查元素和电荷是否守恒。",
    swr: "把题干中的条件、现象和推论连起来，核对每一步的依据。"
  };

  // Prefer the paper score for practice. Never compare a scaled score with a raw mean.
  function practiceFocus({ activeSubjects, stats }, student) {
    const value = id => student ? student.scores[id] : stats[id]?.mean;
    const present = id => stats[id]?.count > 0 && Number.isFinite(value(id));
    const rows = activeSubjects.filter(sub =>
      sub.full > 0 && present(sub.id) && !(sub.isScaled && sub.rawId && present(sub.rawId))
    ).map(sub => {
      const score = value(sub.id);
      const mean = stats[sub.id].mean;
      return { sub, score, mean, rate: score / sub.full, gap: (score - mean) / sub.full };
    });
    // Compare gaps on a common scale for 100- and 150-point subjects.
    const belowMean = rows.filter(row => row.gap < 0 && fmtNum(row.score) !== fmtNum(row.mean));
    const focus = belowMean.length
      ? belowMean.sort((a, b) => a.gap - b.gap || a.rate - b.rate)[0]
      : rows.sort((a, b) => a.rate - b.rate)[0];
    if (!focus) return null;
    const { sub, score, mean, rate } = focus;
    const key = sub.rawId || sub.id;
    const label = sub.label.replace(/[（(](原始|赋分)[）)]$/, "");
    const name = sub.isScaled ? `${label}（赋分）` : sub.scaledId ? `${label}（原始分）` : label;
    const pct = (rate * 100).toFixed(1);
    const delta = (-focus.gap * 100).toFixed(1);
    const reason = belowMean.length && Number(delta)
      ? `得分率比班均低 ${delta} 个百分点。`
      : `得分率 ${pct}%，可从这科开始巩固。`;
    const result = student
      ? `${name} ${fmtNum(score)}/${sub.full}，班均 ${fmtNum(mean)} 分。${reason}`
      : `${name}均分 ${fmtNum(mean)}/${sub.full}，得分率 ${pct}%（${stats[sub.id].count} 人），在本场各科中最低。`;
    return {
      label, result,
      practice: prompts[key] || "先标出题目条件，再逐步写出答案和每一步的依据。",
      example: rate >= 1 ? "一道有挑战的新题" : "一道最不确定的题"
    };
  }

  function reviewSteps(ctx, mode, student) {
    const focus = practiceFocus(ctx, student);
    const { list, stats: { tf } } = ctx;
    let summary = "本场暂无有效总分。";
    if (student && Number.isFinite(student.tf)) {
      const peers = list.filter(s => s !== student && s.tf === student.tf).length;
      const raw = Number.isFinite(student.tr) && dataset.hasAssignedTotal
        ? `（原始总分 ${fmtNum(student.tr)} 分）` : "";
      summary = `${dataset.hasAssignedTotal ? "赋分" : ""}总分 ${fmtNum(student.tf)} 分${raw}，班均 ${fmtNum(tf.mean)} 分。`;
      if (peers) summary += `另有 ${peers} 人同分。`;
    } else if (!student && tf.count) {
      summary = `本场 ${tf.count} 人，${dataset.hasAssignedTotal ? "赋分" : ""}总分平均 ${fmtNum(tf.mean)} 分，中位数 ${fmtNum(tf.median)} 分。`;
    }
    if (!focus) return [["本场成绩", summary], ["分科情况", "暂无分科成绩，暂不指定练习科目。"]];
    const { label, result, practice, example } = focus;
    if (mode === "class") return [
      ["全班表现", summary],
      ["讲评重点", `${result}请每位同学选出${example}，按题号统计。`],
      ["课堂讲评", `选出票数最多的一题，先独立思考 2 分钟。${practice}`],
      ["课后检查", "隔天换一道同类题独立作答。统计答对人数，下一课只讲仍有分歧的步骤。"]
    ];
    if (mode === "personal") return [
      ["本场成绩", summary],
      ["先看一科", result],
      ["重新作答", `选${example}，不看答案独立作答。${practice}`],
      ["验证掌握", "把自己卡住的那一步写成一句提醒。两天后做两道同类题，核对能否独立写出关键步骤。"]
    ];
    return [
      ["本周重点", result],
      ["第 1 天", `用 15 分钟做一道${label}题，写下最难解释的一步。${practice}`],
      ["第 2 至 5 天", "每天限时 10 分钟，做一道同类题。记录用时和出错步骤，次日先重做前一天的错题。"],
      ["第 6 至 7 天", "第 6 天抽三道新题独立完成，第 7 天复查。若有题未能独立答对，下周从对应步骤开始练。"]
    ];
  }

  window.openReview = function openReview(ctx) {
    if (document.getElementById("reviewDialog")?.open) return;
    let mode = ctx.p && ["personal", "trend", "simulator"].includes(activeTab) ? "personal" : "class";
    const exam = examCatalog.find(item => item.id === currentExamId);
    const title = cleanExamTitle(exam?.title || dataset.title);
    const dialog = document.createElement("dialog");
    dialog.id = "reviewDialog";
    dialog.setAttribute("aria-labelledby", "reviewTitle");
    dialog.innerHTML = `
      <div class="review-head">
        <div><h2 id="reviewTitle">复盘建议</h2><p>${escHtml(title)}</p></div>
        <button type="button" class="btn" id="reviewClose" title="关闭" aria-label="关闭复盘建议">${icon("X")}</button>
      </div>
      <div class="review-modes" role="group" aria-label="复盘模板">
        ${Object.entries(templates).map(([id, label]) => `<button type="button" data-review="${id}">${label}</button>`).join("")}
      </div>
      <select class="ctrl-select" id="reviewStudent" aria-label="复盘对象"></select>
      <dl id="reviewSteps" aria-live="polite"></dl>
      <div class="review-foot">
        <span role="status"></span>
        <button type="button" class="btn btn-primary" id="reviewCopy">${icon("Copy")}复制建议</button>
      </div>`;
    const picker = dialog.querySelector("#reviewStudent");
    const steps = dialog.querySelector("#reviewSteps");
    const status = dialog.querySelector("[role=status]");
    const copy = dialog.querySelector("#reviewCopy");
    const modes = dialog.querySelectorAll("[data-review]");
    const students = ctx.list.slice().sort(compareStudentsForRank);
    picker.add(new Option("", ""));
    students.forEach((s, index) => {
      const score = Number.isFinite(s.tf) ? `${fmtNum(s.tf)} 分` : "暂无总分";
      picker.add(new Option(`${dName(s)} · ${score}`, index));
    });
    if (mode === "personal") picker.selectedIndex = students.indexOf(ctx.p) + 1;
    let text;
    function render() {
      modes.forEach(button => button.setAttribute("aria-pressed", button.dataset.review === mode));
      picker.classList.toggle("hidden", mode === "class");
      picker.options[0].text = mode === "week" ? "全班" : "选择学生";
      const student = mode !== "class" ? students[picker.selectedIndex - 1] : null;
      const rows = mode === "personal" && !student ? [] : reviewSteps(ctx, mode, student);
      const target = student ? dName(student) : "全班";
      text = [`${title} · ${target} · ${templates[mode]}`, ...rows.map(([k, v]) => `${k}：${v}`)].join("\n");
      steps.innerHTML = rows.map(([k, v]) => `<div><dt>${escHtml(k)}</dt><dd>${escHtml(v)}</dd></div>`).join("");
      steps.scrollTop = 0;
      status.textContent = rows.length ? `${target} · ${templates[mode]}` : "尚未选择学生";
      copy.disabled = !rows.length;
      copy.innerHTML = `${icon("Copy")}复制建议`;
    }
    modes.forEach(button => button.addEventListener("click", () => {
      mode = button.dataset.review;
      render();
    }));
    picker.addEventListener("change", render);
    copy.addEventListener("click", async () => {
      const content = text;
      try {
        await navigator.clipboard.writeText(content);
      } catch {
        if (!dialog.open || text !== content) return;
        const field = document.createElement("textarea");
        field.readOnly = true;
        field.value = content;
        dialog.append(field);
        field.select();
        let done = false;
        try { done = document.execCommand("copy"); } catch {}
        field.remove();
        copy.focus();
        if (!done) {
          const range = document.createRange();
          range.selectNodeContents(steps);
          window.getSelection().removeAllRanges();
          window.getSelection().addRange(range);
          status.textContent = "自动复制失败，已选中建议";
          return;
        }
      }
      if (text === content) copy.innerHTML = `${icon("Check")}已复制`;
    });
    dialog.querySelector("#reviewClose").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    render();
    document.body.append(dialog);
    dialog.showModal();
  };
})();
