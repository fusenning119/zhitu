'use strict';
(() => {
    const panels = document.querySelector('main');
    const handles = {left: $('leftSplit'), right: $('rightSplit')};
    const storageKey = 'source-reader.panel-widths.v1';
    const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
    let preferred = {};
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey));
        for (const side of Object.keys(handles)) {
            if (Number.isFinite(saved?.[side])) preferred[side] = saved[side];
        }
    } catch { /* Storage may be unavailable when opening a local HTML file. */ }

    function limits() {
        const width = panels.clientWidth;
        const small = width <= 880;
        return {width, left: small ? 124 : 145, right: small ? 200 : 230,
            available: width - (small ? 180 : 245),
            defaultLeft: small ? 150 : clamp(width * .18, 180, 265),
            defaultRight: small ? 265 : clamp(width * .32, 300, 560)};
    }
    function render() {
        const l = limits();
        if (l.width <= 650) return;
        let left = Math.max(l.left, preferred.left ?? l.defaultLeft);
        let right = Math.max(l.right, preferred.right ?? l.defaultRight);
        if (left + right > l.available) {
            // Shrink the space above the two minima proportionally on smaller windows.
            const share = (left - l.left) / (left + right - l.left - l.right);
            left = l.left + share * (l.available - l.left - l.right);
            right = l.available - left;
        }
        for (const [side, value, other] of [['left', left, right], ['right', right, left]]) {
            panels.style.setProperty('--' + side + '-width', Math.round(value) + 'px');
            const h = handles[side];
            h.setAttribute('aria-valuemin', l[side]);
            h.setAttribute('aria-valuemax', Math.round(l.available - other));
            h.setAttribute('aria-valuenow', Math.round(value));
            h.setAttribute('aria-valuetext', Math.round(value) + ' 像素');
        }
    }
    function save() {
        try { localStorage.setItem(storageKey, JSON.stringify(preferred)); } catch {}
    }
    function resize(side, requested) {
        const l = limits();
        const other = side === 'left' ? 'right' : 'left';
        const currentOther = Number(handles[other].getAttribute('aria-valuenow'));
        preferred[other] = currentOther;
        preferred[side] = clamp(requested, l[side], l.available - currentOther);
        render();
    }
    let drag = null;
    for (const [side, handle] of Object.entries(handles)) {
        const direction = side === 'left' ? 1 : -1;
        const width = () => Number(handle.getAttribute('aria-valuenow'));
        handle.onpointerdown = event => {
            if (event.button !== 0 || drag) return;
            event.preventDefault();
            handle.focus({preventScroll:true});
            handle.setPointerCapture(event.pointerId);
            drag = {handle, pointer:event.pointerId, x:event.clientX, width:width()};
            handle.classList.add('dragging');
            document.body.classList.add('resizing');
        };
        handle.onpointermove = event => {
            if (drag?.handle === handle && drag.pointer === event.pointerId)
                resize(side, drag.width + direction * (event.clientX - drag.x));
        };
        const finish = event => {
            if (drag?.handle !== handle || drag.pointer !== event.pointerId) return;
            drag = null;
            handle.classList.remove('dragging');
            document.body.classList.remove('resizing');
            save();
        };
        handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = finish;
        handle.ondblclick = () => {
            delete preferred[side];
            render();
            save();
        };
        handle.onkeydown = event => {
            if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            resize(side, width() + direction * (event.key === 'ArrowLeft' ? -16 : 16));
            save();
        };
    }
    render();
    window.addEventListener('resize', render);
    const canvas = $('graph');
    let previous = {width:canvas.clientWidth, height:canvas.clientHeight};
    new ResizeObserver(() => {
        const width = canvas.clientWidth, height = canvas.clientHeight;
        if (state.points.size && width && height && previous.width && previous.height) {
            state.camera.x += (width - previous.width) / 2;
            state.camera.y += (height - previous.height) / 2;
            transform();
        }
        previous = {width, height};
    }).observe(canvas);
})();
