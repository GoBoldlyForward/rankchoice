/*!
 * rankchoice.js — drop-in replacement for <select multiple> that captures
 * both chosen values and their ordered position. Native form submission is
 * preserved via ordered hidden <input>s.
 */
(function () {
    "use strict";

    var HANDLE_SVG =
        '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">' +
        '<circle cx="6" cy="3.5" r="1.4"/><circle cx="10" cy="3.5" r="1.4"/>' +
        '<circle cx="6" cy="8" r="1.4"/><circle cx="10" cy="8" r="1.4"/>' +
        '<circle cx="6" cy="12.5" r="1.4"/><circle cx="10" cy="12.5" r="1.4"/>' +
        '</svg>';

    var instances = new Map();

    function init(selectEl) {
        if (!(selectEl instanceof HTMLSelectElement)) return null;
        if (instances.has(selectEl)) return instances.get(selectEl);
        var inst = build(selectEl);
        instances.set(selectEl, inst);
        return inst;
    }

    function initAll(scope) {
        (scope || document).querySelectorAll("select[data-rankchoice]").forEach(init);
    }

    function build(selectEl) {
        var options = Array.from(selectEl.options).map(function (opt) {
            return {
                id: opt.value,
                label: opt.textContent.trim(),
                emoji: opt.dataset.emoji || ""
            };
        });
        var allIds = options.map(function (o) { return o.id; });

        // data-value preserves user order; native selectedOptions arrive in option order.
        var initial;
        if (selectEl.dataset.value) {
            initial = selectEl.dataset.value.split(",").map(function (s) { return s.trim(); });
        } else {
            initial = Array.from(selectEl.selectedOptions).map(function (o) { return o.value; });
        }
        var selected = initial.filter(function (id) { return allIds.indexOf(id) !== -1; });

        var elements = {};
        var enterTimer = null;
        var pending = null;
        var drag = null;
        var THRESHOLD = 5;
        var name = selectEl.getAttribute("name");

        var root = document.createElement("div");
        root.className = "rcf-root";
        selectEl.parentNode.insertBefore(root, selectEl);
        root.appendChild(selectEl);
        selectEl.disabled = true;   // excludes from form submission
        selectEl.hidden = true;

        var list = document.createElement("div");
        list.className = "rcf-list";
        list.setAttribute("role", "group");
        list.setAttribute("aria-label",
            selectEl.dataset.label || (name ? "Rank " + name : "Ranked multi-select"));
        root.appendChild(list);

        var hiddenWrap = document.createElement("div");
        hiddenWrap.hidden = true;
        root.appendChild(hiddenWrap);

        var rankLabel = document.createElement("div");
        rankLabel.className = "rcf-section";
        rankLabel.innerHTML = 'Your ranking <span class="rcf-hint">drag to reorder</span>';

        var moreLabel = document.createElement("div");
        moreLabel.className = "rcf-section";
        moreLabel.textContent = "Tap to add";

        options.forEach(function (opt, i) {
            var row = document.createElement("div");
            row.className = "rcf-row";
            row.dataset.id = opt.id;
            row.dataset.label = opt.label;
            row.setAttribute("role", "button");
            row.tabIndex = 0;
            row.setAttribute("aria-pressed", "false");
            row.style.animationDelay = (i * 45) + "ms";
            row.innerHTML =
                '<span class="rcf-marker" aria-hidden="true"></span>' +
                (opt.emoji ? '<span class="rcf-emoji" aria-hidden="true"></span>' : "") +
                '<span class="rcf-label"></span>' +
                '<span class="rcf-handle" aria-hidden="true">' + HANDLE_SVG + "</span>";
            if (opt.emoji) row.querySelector(".rcf-emoji").textContent = opt.emoji;
            row.querySelector(".rcf-label").textContent = opt.label;
            elements[opt.id] = row;

            row.addEventListener("pointerdown", function (e) { onPointerDown(e, opt.id); });
            row.addEventListener("keydown", function (e) { onKeyDown(e, opt.id); });
            row.addEventListener("transitionend", function (e) {
                if (e.propertyName === "translate") row.classList.remove("flip");
            });
        });

        function unselectedIds() {
            return allIds.filter(function (id) { return selected.indexOf(id) === -1; });
        }

        function playReveal(labelEl) {
            labelEl.classList.remove("rcf-section-enter");
            void labelEl.offsetWidth;
            labelEl.classList.add("rcf-section-enter");
        }

        // Move only out-of-position nodes so settled rows keep their transitions.
        function renderOrder() {
            var unsel = unselectedIds();
            var hasRanking = selected.length > 0;
            var showMore = hasRanking && unsel.length > 0;
            var rankLabelNew = hasRanking && !rankLabel.parentNode;
            var moreLabelNew = showMore && !moreLabel.parentNode;

            var target = [];
            if (hasRanking) target.push(rankLabel);
            selected.forEach(function (id) { target.push(elements[id]); });
            if (showMore) target.push(moreLabel);
            unsel.forEach(function (id) { target.push(elements[id]); });

            if (!hasRanking && rankLabel.parentNode) rankLabel.remove();
            if (!showMore && moreLabel.parentNode) moreLabel.remove();

            for (var i = 0; i < target.length; i++) {
                if (list.children[i] !== target[i]) {
                    list.insertBefore(target[i], list.children[i] || null);
                }
            }

            if (rankLabelNew) playReveal(rankLabel);
            if (moreLabelNew) playReveal(moreLabel);

            selected.forEach(function (id, i) { updateRow(id, true, i + 1); });
            unsel.forEach(function (id) { updateRow(id, false, 0); });
        }

        function updateRow(id, isSel, position) {
            var el = elements[id];
            el.classList.toggle("selected", isSel);
            el.setAttribute("aria-pressed", isSel ? "true" : "false");
            el.querySelector(".rcf-marker").textContent = isSel ? String(position) : "";
            var labelText = el.dataset.label;
            el.setAttribute("aria-label", isSel
                ? labelText + ", position " + position + " in your ranking. Press Enter to remove, arrow keys to reorder."
                : labelText + ", not selected. Press Enter to add to your ranking.");
        }

        function captureRects() {
            var r = {};
            allIds.forEach(function (id) { r[id] = elements[id].getBoundingClientRect(); });
            return r;
        }

        // FLIP: pin each row visually, then release into new slot. Reads/writes
        // are split into phases so the list reflows once (not per row).
        function animateFLIP(before, skipId) {
            var listRect = list.getBoundingClientRect();
            var moves = [];
            allIds.forEach(function (id) {
                if (id === skipId) return;
                var b = before[id];
                if (!b) return;
                var el = elements[id];
                var x = b.left - listRect.left - el.offsetLeft;
                var y = b.top - listRect.top - el.offsetTop;
                if (Math.abs(x) >= 0.5 || Math.abs(y) >= 0.5) {
                    moves.push({ el: el, x: x, y: y });
                }
            });
            if (moves.length === 0) return;
            moves.forEach(function (m) {
                m.el.classList.remove("flip");
                m.el.style.translate = m.x + "px " + m.y + "px";
            });
            void list.offsetWidth;
            moves.forEach(function (m) {
                m.el.classList.add("flip");
                m.el.style.translate = "";
            });
        }

        function syncNative() {
            // Native select sees option-order; use getValue() for ranked order.
            Array.from(selectEl.options).forEach(function (opt) {
                opt.selected = selected.indexOf(opt.value) !== -1;
            });
            hiddenWrap.textContent = "";
            if (!name) return;
            selected.forEach(function (id) {
                var input = document.createElement("input");
                input.type = "hidden";
                input.name = name + "[]";
                input.value = id;
                hiddenWrap.appendChild(input);
            });
        }

        function emitChange() {
            syncNative();
            selectEl.dispatchEvent(new Event("change", { bubbles: true }));
            selectEl.dispatchEvent(new CustomEvent("rankchoice:change", {
                bubbles: true,
                detail: { value: selected.slice() }
            }));
        }

        function toggle(id) {
            var before = captureRects();
            var idx = selected.indexOf(id);
            var added = idx === -1;
            if (added) selected.push(id);
            else selected.splice(idx, 1);
            renderOrder();
            animateFLIP(before);
            emitChange();
            if (added) {
                var el = elements[id];
                el.classList.remove("just-ranked");
                void el.offsetWidth;
                el.classList.add("just-ranked");
                setTimeout(function () { el.classList.remove("just-ranked"); }, 380);
            }
        }

        function moveSelected(id, dir) {
            var i = selected.indexOf(id);
            if (i < 0) return;
            var j = i + dir;
            if (j < 0 || j >= selected.length) return;
            var before = captureRects();
            selected.splice(j, 0, selected.splice(i, 1)[0]);
            renderOrder();
            animateFLIP(before);
            emitChange();
            elements[id].focus();
        }

        function onKeyDown(e, id) {
            if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
                e.preventDefault();
                toggle(id);
            } else if (e.key === "ArrowUp" && selected.indexOf(id) !== -1) {
                e.preventDefault();
                moveSelected(id, -1);
            } else if (e.key === "ArrowDown" && selected.indexOf(id) !== -1) {
                e.preventDefault();
                moveSelected(id, 1);
            }
        }

        function onPointerDown(e, id) {
            if (e.pointerType === "mouse" && e.button !== 0) return;
            list.classList.remove("is-entering");
            var rect = elements[id].getBoundingClientRect();
            pending = {
                id: id,
                el: elements[id],
                startX: e.clientX,
                startY: e.clientY,
                isSelected: selected.indexOf(id) !== -1,
                grabOffsetY: e.clientY - rect.top,
                pointerId: e.pointerId,
                dragging: false,
                moved: false
            };
            window.addEventListener("pointermove", onPointerMove);
            window.addEventListener("pointerup", onPointerUp);
            window.addEventListener("pointercancel", onPointerUp);
        }

        function onPointerMove(e) {
            if (!pending || e.pointerId !== pending.pointerId) return;
            var dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
            if (!pending.dragging) {
                if (dist > THRESHOLD) pending.moved = true;
                if (!pending.isSelected) return;
                if (dist <= THRESHOLD) return;
                startDrag();
            }
            dragMove(e);
        }

        function startDrag() {
            pending.dragging = true;
            drag = pending;
            drag.el.classList.remove("flip");
            drag.el.classList.add("dragging");
            drag.el.style.zIndex = "30";
            document.body.style.cursor = "grabbing";
        }

        function dragMove(e) {
            var listTop = list.getBoundingClientRect().top;
            var h = drag.el.offsetHeight;
            var relTop = e.clientY - drag.grabOffsetY - listTop;

            // Slack of half a row lets the drag center cross first/last midpoint.
            var minTop = Infinity, maxTop = -Infinity;
            selected.forEach(function (id) {
                var t = elements[id].offsetTop;
                if (t < minTop) minTop = t;
                if (t > maxTop) maxTop = t;
            });
            var slack = h / 2;
            relTop = Math.max(minTop - slack, Math.min(relTop, maxTop + slack));
            var center = relTop + h / 2;

            var others = selected.filter(function (id) { return id !== drag.id; });
            var insertAt = others.length;
            for (var i = 0; i < others.length; i++) {
                var oel = elements[others[i]];
                if (center < oel.offsetTop + oel.offsetHeight / 2) { insertAt = i; break; }
            }
            var next = others.slice(0, insertAt).concat([drag.id], others.slice(insertAt));

            if (next.join("|") !== selected.join("|")) {
                var before = captureRects();
                selected = next;
                renderOrder();
                animateFLIP(before, drag.id);
                emitChange();
            }

            // Translate has no transition while .dragging — tracks pointer exactly.
            drag.el.style.translate = "0 " + (relTop - drag.el.offsetTop) + "px";
        }

        function onPointerUp(e) {
            if (!pending || e.pointerId !== pending.pointerId) return;
            window.removeEventListener("pointermove", onPointerMove);
            window.removeEventListener("pointerup", onPointerUp);
            window.removeEventListener("pointercancel", onPointerUp);
            if (pending.dragging) {
                endDrag();
            } else if (!pending.moved && e.type !== "pointercancel") {
                toggle(pending.id);
            }
            pending = null;
        }

        function endDrag() {
            var el = drag.el;
            document.body.style.cursor = "";
            // .dragging → .flip eases translate, scale, rotate together.
            el.classList.remove("dragging");
            el.classList.add("flip");
            el.style.translate = "";
            var done = function (ev) {
                if (ev.propertyName !== "translate") return;
                el.classList.remove("flip");
                el.style.zIndex = "";
                el.removeEventListener("transitionend", done);
            };
            el.addEventListener("transitionend", done);
            setTimeout(function () {   // safety net if no transition fires
                el.classList.remove("flip");
                el.style.zIndex = "";
            }, 480);
            drag = null;
        }

        function getValue() {
            return selected.slice();
        }

        function setValue(ids) {
            var before = captureRects();
            selected = (ids || []).filter(function (id) { return allIds.indexOf(id) !== -1; });
            renderOrder();
            animateFLIP(before);
            emitChange();
        }

        function destroy() {
            if (enterTimer) clearTimeout(enterTimer);
            window.removeEventListener("pointermove", onPointerMove);
            window.removeEventListener("pointerup", onPointerUp);
            window.removeEventListener("pointercancel", onPointerUp);
            var parent = root.parentNode;
            if (parent) parent.insertBefore(selectEl, root);
            selectEl.disabled = false;
            selectEl.hidden = false;
            root.remove();
            instances.delete(selectEl);
        }

        list.classList.add("is-entering");
        renderOrder();
        syncNative();
        enterTimer = setTimeout(function () {
            list.classList.remove("is-entering");
        }, 900);

        return {
            element: selectEl,
            root: root,
            getValue: getValue,
            setValue: setValue,
            destroy: destroy
        };
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", function () { initAll(document); });
    } else {
        initAll(document);
    }

    window.RankChoice = {
        init: init,
        initAll: initAll,
        instances: instances
    };
})();
