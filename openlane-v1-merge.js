'use strict';

{
  const get = id => document.getElementById(id);
  const catalog = get('merge-catalog');
  const group = get('merge-category');
  const segmentSelect = get('merge-segment');
  const mode = get('merge-mode');
  const dimension = get('merge-dimension');
  const trackSelect = get('merge-track');
  const canvas = get('merge-canvas');
  const ctx = canvas.getContext('2d');
  const panel = get('merge-plot-panel');
  const status = get('merge-status');
  const legend = get('merge-legend');
  const pointDetails = get('merge-point');
  const routeControl = get('merge-route');
  const grid3DControl = get('merge-grid-3d');
  const margin = { left: 65, top: 27, right: canvas.width - 26, bottom: canvas.height - 46 };
  const midpoint = [(margin.left + margin.right)/2,(margin.top + margin.bottom)/2];
  const colors = ['#ffcf60','#70dff5','#a7e890','#f09ec8','#b7a6ff','#ff996c'];
  const defaultSegment = 'segment-8679184381783013073_7740_000_7760_000_with_camera_labels';
  const groupNames = {
    curve_case: 'Đường cong', extreme_weather_case: 'Thời tiết xấu', intersection_case: 'Giao lộ',
    merge_split_case: 'Nhập / tách làn', night_case: 'Ban đêm', up_down_case: 'Lên / xuống dốc'
  };
  const number = value => value.toLocaleString('vi-VN');
  let segment = null, activeScript = null, view = null, overview = null, gesture = null;
  let rows = [], route = [], picked = null;
  let yaw = 0.48, pitch = 0.54, pivot = [0,0,0];
  let bounds3D = null;

  function pointList(values, grouped) {
    const stride = grouped ? 4 : 3;
    const result = [];
    for (let i = 0; i < values.length; i += stride) result.push({
      x: values[i]*(grouped ? openLaneV1MergeIndex.cellSize : 1),
      y: values[i+1]*(grouped ? openLaneV1MergeIndex.cellSize : 1),
      z: values[i+2]*(grouped ? openLaneV1MergeIndex.heightStep : 1),
      count: grouped ? values[i+3] : undefined
    });
    return result;
  }

  function project(x,y,z) {
    if (dimension.value !== '3d') return [-y,-x];
    const forward = x-pivot[0], left = y-pivot[1], height = z-pivot[2];
    const along = forward*Math.cos(yaw) + left*Math.sin(yaw);
    const across = forward*Math.sin(yaw) - left*Math.cos(yaw);
    return [across,-along*Math.sin(pitch)-height*Math.cos(pitch)];
  }

  function plotPixel(x,y,z=0) {
    const [u,v] = project(x,y,z);
    return [view.x + u*view.scale,view.y + v*view.scale];
  }

  function inside(x,y) {
    return x >= margin.left && x <= margin.right && y >= margin.top && y <= margin.bottom;
  }

  function fit() {
    const points = [...rows.flatMap(row => row.points),...route];
    if (dimension.value === '3d') {
      const min = [0,0,0], max = [0,0,0];
      let zMin = Infinity, zMax = -Infinity;
      for (const {x,y,z} of points) [x,y,z].forEach((value,index) => {
        min[index] = Math.min(min[index],value);
        max[index] = Math.max(max[index],value);
      });
      for (const row of rows) for (const {z} of row.points) {
        zMin = Math.min(zMin,z);
        zMax = Math.max(zMax,z);
      }
      bounds3D = {min,max,zMin,zMax};
      pivot = min.map((value,index) => (value+max[index])/2);
    }
    const [u,v] = project(0,0,0);
    let uMin=u, uMax=u, vMin=v, vMax=v;
    for (const {x,y,z} of points) {
      const [a,b] = project(x,y,z);
      uMin=Math.min(uMin,a); uMax=Math.max(uMax,a);
      vMin=Math.min(vMin,b); vMax=Math.max(vMax,b);
    }
    if (dimension.value === '3d') {
      const width = 2*Math.max(Math.abs(uMin),Math.abs(uMax));
      const height = 2*Math.max(Math.abs(vMin),Math.abs(vMax));
      const scale = Math.min((margin.right-margin.left-100)/Math.max(10,width+8),
        (margin.bottom-margin.top)/Math.max(10,height+8));
      return {x:midpoint[0]-40,y:midpoint[1],scale};
    }
    const scale = Math.min((margin.bottom-margin.top)/Math.max(10,vMax-vMin+8),
      (margin.right-margin.left)/Math.max(10,uMax-uMin+8));
    return {x:midpoint[0]-(uMin+uMax)*scale/2,y:midpoint[1]-(vMin+vMax)*scale/2,scale};
  }

  function grid(begin, end, origin, leftToRight) {
    const desired = 65/view.scale;
    const power = 10 ** Math.floor(Math.log10(desired));
    const step = [1,2,5,10].find(factor => factor*power >= desired)*power;
    const first = Math.ceil((origin-end)/view.scale/step);
    const last = Math.floor((origin-begin)/view.scale/step);
    const precision = Math.max(0,-Math.floor(Math.log10(step)));
    for (let i = first; i <= last; i++) {
      const value = i*step;
      const pixel = origin-value*view.scale;
      ctx.strokeStyle = i === 0 ? '#8295af' : '#35465b';
      ctx.beginPath();
      if (leftToRight) {
        ctx.moveTo(pixel,margin.top); ctx.lineTo(pixel,margin.bottom);
        ctx.textAlign = 'center'; ctx.fillText(value.toFixed(precision),pixel,margin.bottom+18);
      } else {
        ctx.moveTo(margin.left,pixel); ctx.lineTo(margin.right,pixel);
        ctx.textAlign = 'right'; ctx.fillText(value.toFixed(precision),margin.left-7,pixel+4);
      }
      ctx.stroke();
    }
  }

  function niceStep(value) {
    const power = 10 ** Math.floor(Math.log10(value));
    return [1,2,5,10].find(factor => factor*power >= value)*power;
  }

  function worldLine(a,b) {
    ctx.beginPath(); ctx.moveTo(...plotPixel(...a)); ctx.lineTo(...plotPixel(...b)); ctx.stroke();
  }

  function drawSpatialGrid() {
    const {min,max} = bounds3D;
    const left = min[1]-1, right = max[1]+1;
    const near = min[0]-2, far = max[0]+2;
    const acrossXZ = Math.abs(Math.sin(yaw)) >= Math.abs(Math.cos(yaw));
    const wallZMin = min[2]-.25, wallZMax = Math.max(1,max[2]+.25);
    const fmt = (value,step) => value.toFixed(Math.max(0,-Math.floor(Math.log10(step))));
    ctx.lineWidth = 1;
    for (const axis of [0,1,2]) {
      const low = [near,left,wallZMin][axis], high = [far,right,wallZMax][axis];
      const unit = [0,0,0]; unit[axis] = 1;
      const a = plotPixel(0,0,0), b = plotPixel(...unit);
      const pixelsPerUnit = Math.max(.01,Math.hypot(b[0]-a[0],b[1]-a[1]));
      const major = niceStep(Math.max(42/pixelsPerUnit,(high-low)/30));
      const minor = major/5;
      const step = minor*pixelsPerUnit >= 7 && (high-low)/minor <= 100 ? minor : major;
      for (let tick = Math.ceil(low/step); tick <= Math.floor(high/step); tick++) {
        const value = tick*step;
        const main = Math.abs(value/major-Math.round(value/major)) < 1e-6;
        ctx.strokeStyle = main ? '#4e647e' : '#2e415a';
        const [start,end] = axis === 0 ? [[value,left,0],[value,right,0]]
          : axis === 1 ? [[near,value,0],[far,value,0]]
            : acrossXZ ? [[near,left,value],[far,left,value]] : [[near,left,value],[near,right,value]];
        worldLine(start,end);
        if (main) {
          const [x,y] = plotPixel(...start);
          ctx.fillStyle = axis === 2 ? '#9fd8ff' : '#b8cbe2';
          ctx.textAlign = axis === 2 ? 'right' : 'center';
          ctx.fillText(fmt(value,major),x+(axis === 2 ? -5 : 0),y+(axis === 2 ? -3 : 14));
        }
      }
    }
    ctx.strokeStyle = '#7c99b8';
    worldLine([near,left,wallZMin],[near,left,wallZMax]);
  }

  function drawHeightScale() {
    const {zMin,zMax} = bounds3D;
    if (!Number.isFinite(zMin)) return;
    const low = Math.min(0,zMin), high = Math.max(0,zMax);
    const step = niceStep(Math.max(.02,(high-low)/5));
    const first = Math.floor(low/step), last = Math.max(first+1,Math.ceil(high/step));
    const x = canvas.width-64, top = margin.top+38, bottom = top+145;
    const position = value => bottom-(value/step-first)*(bottom-top)/(last-first);
    ctx.fillStyle = '#202f43'; ctx.fillRect(x-34,top-24,91,bottom-top+45);
    ctx.fillStyle = '#dce7f7'; ctx.textAlign = 'center'; ctx.fillText('Thước z (m)',x+10,top-8);
    ctx.strokeStyle = '#9fd8ff'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x,top); ctx.lineTo(x,bottom); ctx.stroke();
    for (let tick=first; tick<=last; tick++) {
      const y = position(tick*step);
      ctx.beginPath(); ctx.moveTo(x-4,y); ctx.lineTo(x+4,y); ctx.stroke();
      ctx.textAlign = 'left';
      ctx.fillText((tick*step).toFixed(Math.max(0,-Math.floor(Math.log10(step)))),x+7,y+4);
    }
    const topOfPoints = position(zMax), bottomOfPoints = position(zMin);
    ctx.fillStyle = '#a7e890'; ctx.fillRect(x-12,topOfPoints,4,Math.max(2,bottomOfPoints-topOfPoints));
    if (picked) {
      const y = position(picked.z);
      ctx.fillStyle = '#fff'; ctx.fillRect(x-15,y-1,16,2);
    }
  }

  function draw() {
    if (!view) return;
    ctx.fillStyle = '#182333';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = '#dce7f7';
    ctx.font = '13px system-ui';
    ctx.lineWidth = 1;
    if (dimension.value === 'bev') {
      grid(margin.top,margin.bottom,view.y,false);
      grid(margin.left,margin.right,view.x,true);
      ctx.textAlign = 'left'; ctx.fillText('x · tiến ↑ (m)',margin.left,18);
      ctx.textAlign = 'center'; ctx.fillText('y · trái ← (m)',midpoint[0],canvas.height-8);
    } else {
      ctx.textAlign = 'left'; ctx.fillText('3D · x tiến, y trái, z cao (m)',margin.left,18);
    }
    ctx.save();
    ctx.beginPath(); ctx.rect(margin.left,margin.top,margin.right-margin.left,margin.bottom-margin.top); ctx.clip();
    if (dimension.value === '3d' && grid3DControl.checked) drawSpatialGrid();
    for (const row of rows) {
      if (!row.visible) continue;
      ctx.fillStyle = row.color;
      for (const point of row.points) {
        const [x,y] = plotPixel(point.x,point.y,point.z);
        if (inside(x,y)) ctx.fillRect(x-1,y-1,2,2);
      }
    }
    if (routeControl.checked && route.length) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5,4]);
      ctx.beginPath();
      ctx.moveTo(...plotPixel(route[0].x,route[0].y,route[0].z));
      for (const point of route.slice(1)) ctx.lineTo(...plotPixel(point.x,point.y,point.z));
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const [ox,oy] = plotPixel(0,0);
    if (dimension.value === '3d') {
      const span = Math.max(1,Math.min(10,55/view.scale));
      for (const [label,color,axis] of [['x','#ff997e',[span,0,0]],['y','#96e6a7',[0,span,0]],['z','#82c5ff',[0,0,span]]]) {
        const [x,y] = plotPixel(...axis);
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.beginPath(); ctx.moveTo(ox,oy); ctx.lineTo(x,y); ctx.stroke();
        ctx.textAlign = 'left'; ctx.fillText(label,x+4,y);
      }
    }
    ctx.fillStyle = '#fff';
    ctx.fillRect(ox-3,oy-3,6,6);
    ctx.textAlign = 'left'; ctx.fillText('Xe ở frame đầu',ox+8,oy-7);
    if (picked) {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      if (dimension.value === '3d' && grid3DControl.checked) {
        ctx.setLineDash([3,3]);
        worldLine([picked.x,picked.y,0],[picked.x,picked.y,picked.z]);
        ctx.setLineDash([]);
      }
      ctx.beginPath(); ctx.arc(...plotPixel(picked.x,picked.y,picked.z),7,0,2*Math.PI); ctx.stroke();
    }
    ctx.restore();
    if (dimension.value === '3d' && grid3DControl.checked) drawHeightScale();
  }

  function choosePoint(x,y) {
    if (!inside(x,y)) return;
    let best = 9, found = null;
    for (const row of rows) {
      if (!row.visible) continue;
      for (const point of row.points) {
        const [px,py] = plotPixel(point.x,point.y,point.z);
        if (!inside(px,py)) continue;
        const distance = Math.hypot(x-px,y-py);
        if (distance < best) { best = distance; found = {...point,label:row.label}; }
      }
    }
    picked = found;
    pointDetails.textContent = found
      ? `${found.label} · x = ${found.x.toFixed(2)} m · y = ${found.y.toFixed(2)} m · z = ${found.z.toFixed(2)} m${found.count ? ` · ${number(found.count)} quan sát trong ô` : ''}`
      : 'Chưa có điểm ở vị trí này. Hãy zoom sát đường vạch rồi bấm một chấm.';
    draw();
  }

  function showLegend(all) {
    legend.replaceChildren();
    for (const row of rows) {
      if (all && rows.length > 12) break;
      const item = document.createElement('span');
      const swatch = document.createElement('i');
      swatch.style.background = row.color;
      swatch.setAttribute('aria-hidden','true');
      if (all) {
        item.append(swatch,row.label);
      } else {
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = true;
        const label = document.createElement('label');
        label.style.display = 'inline-flex';
        label.append(check,row.label);
        item.append(swatch,label);
        check.addEventListener('change',() => {
          row.visible = check.checked;
          picked = null;
          pointDetails.textContent = '';
          draw();
        });
      }
      legend.append(item);
    }
    if (all && rows.length > 12) legend.append(`${number(rows.length)} nhóm đường trong khung nhìn. Chọn một đường vạch để xem riêng.`);
  }

  function render() {
    if (!segment) return;
    const all = mode.value === 'all';
    const examples = mode.value === 'first' ? segment.examples.slice(0,1) : segment.examples;
    get('merge-track-label').hidden = !all;
    rows = all ? segment.layers.map((layer,i) => ({
      label: layer.trackId === null ? `Không có track_id · category ${layer.categories.join(', ')}` : `track_id ${layer.trackId}`,
      color: colors[i%colors.length], visible: true, points: pointList(layer.cells,true), index: i
    })).filter(row => trackSelect.value === '' || String(row.index) === trackSelect.value)
      : examples.map((frame,i) => ({
        label: `Frame ${i+1} · ${frame.id}`, color: colors[i], visible: true, points: pointList(frame.xyz,false)
      }));
    route = pointList(all ? segment.route : examples.flatMap(frame => frame.position),false);
    overview = fit();
    view = {...overview};
    picked = null;
    status.textContent = all
      ? `${number(segment.frameCount)} frame · ${number(segment.pointCount)} quan sát xyz · ${number(segment.cellCount)} ô theo track_id. Lưới ${openLaneV1MergeIndex.cellSize} m theo x/y và ${openLaneV1MergeIndex.heightStep} m theo z.`
      : `${examples.length} frame đầu · ${number(rows.reduce((sum,row) => sum+row.points.length,0))} điểm xyz. Mỗi màu là một frame.`;
    if (segment.skipped) status.textContent += ` Bỏ qua ${segment.skipped} frame thiếu dữ liệu biến đổi.`;
    showLegend(all);
    pointDetails.textContent = '';
    draw();
  }

  function setSegment() {
    const name = segmentSelect.value;
    panel.hidden = true;
    segment = null;
    view = null;
    gesture = null;
    picked = null;
    if (!name) return;
    status.textContent = 'Đang đọc kết quả ghép đã tính cho segment này…';
    activeScript?.remove();
    const script = document.createElement('script');
    script.src = `OpenLane-V1/_merged/${name}.js`;
    script.addEventListener('error',() => {
      if (segmentSelect.value === name) status.textContent = 'Chưa đọc được kết quả ghép của segment này.';
    });
    activeScript = script;
    document.head.append(script);
  }

  function chooseGroup() {
    const entries = openLaneV1MergeIndex.segments.filter(row => group.value === '' || row.categories.includes(group.value));
    const current = segmentSelect.value || defaultSegment;
    segmentSelect.replaceChildren(...entries.map(row => new Option(
      `${row.segment.replace('segment-','').replace('_with_camera_labels','')} · ${row.frameCount} frame`,row.segment)));
    if (entries.some(entry => entry.segment === current)) segmentSelect.value = current;
    setSegment();
  }

  window.loadOpenLaneV1Merged = (name,data) => {
    if (segmentSelect.value !== name) return;
    segment = data;
    panel.hidden = false;
    trackSelect.replaceChildren(new Option('Tất cả đường',''),...data.layers.map((layer,index) =>
      new Option(layer.trackId === null ? `category ${layer.categories.join(', ')} · không có ID` : `track_id ${layer.trackId}`,index)));
    const format = xyz => xyz.map(value => value.toFixed(3)).join(', ');
    get('merge-example').textContent = data.examples.filter(frame => frame.check).map(frame => {
      const {line,point,camera,vehicle,global,local} = frame.check;
      return [
        `Frame ${frame.id} · lane_lines[${line}] · điểm ${point}`,
        `Camera       (${format(camera)}) m`,
        `Xe ở frame i (${format(vehicle)}) m`,
        `Global       (${format(global)}) m`,
        `Xe frame đầu (${format(local)}) m`
      ].join('\n');
    }).join('\n\n');
    render();
  };

  function pointer(event) {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX-rect.left)*canvas.width/rect.width,(event.clientY-rect.top)*canvas.height/rect.height];
  }

  function zoom(factor,[x,y]) {
    if (!view) return;
    const scale = Math.min(overview.scale*128,Math.max(overview.scale/2,view.scale*factor));
    const ratio = scale/view.scale;
    view = { x: x+(view.x-x)*ratio, y: y+(view.y-y)*ratio, scale };
    draw();
  }

  canvas.addEventListener('wheel',event => {
    if (!view || !inside(...pointer(event))) return;
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1.25 : .8,pointer(event));
  },{passive:false});
  canvas.addEventListener('pointerdown',event => {
    if (!view || event.button !== 0 || !inside(...pointer(event))) return;
    gesture = {
      id:event.pointerId, from:pointer(event), client:[event.clientX,event.clientY], x:view.x, y:view.y, yaw, pitch,
      rotate: dimension.value === '3d' && !event.shiftKey, moved:false
    };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove',event => {
    if (gesture?.id !== event.pointerId) return;
    const [x,y] = pointer(event);
    const dx=x-gesture.from[0], dy=y-gesture.from[1];
    if (!gesture.moved && Math.hypot(dx,dy)<4) return;
    gesture.moved = true;
    if (gesture.rotate) {
      const horizontal = event.clientX-gesture.client[0];
      const vertical = event.clientY-gesture.client[1];
      yaw = gesture.yaw+horizontal*.0022;
      pitch = Math.max(-1.45,Math.min(1.45,gesture.pitch+vertical*.0018));
    } else {
      view.x = gesture.x+dx; view.y = gesture.y+dy;
    }
    draw();
  });
  canvas.addEventListener('pointerup',event => {
    if (gesture?.id !== event.pointerId) return;
    if (!gesture.moved) choosePoint(...pointer(event));
    gesture = null;
  });
  canvas.addEventListener('lostpointercapture',event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
  canvas.addEventListener('keydown',event => {
    const direction = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if (!view || !direction) return;
    event.preventDefault();
    const [x,y] = direction;
    if (dimension.value === '3d' && !event.shiftKey) {
      yaw += x*.035;
      pitch = Math.max(-1.45,Math.min(1.45,pitch+y*.035));
    } else {
      view.x += x*20; view.y += y*20;
    }
    draw();
  });
  get('merge-in').addEventListener('click',() => zoom(1.5,midpoint));
  get('merge-out').addEventListener('click',() => zoom(1/1.5,midpoint));
  function resetAngle(nextYaw,nextPitch) {
    if (!segment) return;
    yaw = nextYaw;
    pitch = nextPitch;
    overview = fit();
    view = {...overview};
    draw();
  }
  get('merge-reset').addEventListener('click',() => resetAngle(0.48,0.54));
  get('merge-angle').addEventListener('click',() => resetAngle(0.48,0.54));
  get('merge-side').addEventListener('click',() => resetAngle(Math.PI/2,0));
  routeControl.addEventListener('change',draw);
  grid3DControl.addEventListener('change',draw);
  segmentSelect.addEventListener('change',setSegment);
  group.addEventListener('change',chooseGroup);
  mode.addEventListener('change',render);
  dimension.addEventListener('change',() => {
    get('merge-3d-controls').hidden = dimension.value !== '3d';
    get('merge-help').textContent = dimension.value === '3d'
      ? 'Kéo chậm để xoay, giữ Shift và kéo để dịch. Thước z bên phải có tỷ lệ riêng để đọc độ cao nhỏ. Bấm một chấm để xem x, y, z.'
      : 'Cuộn để zoom, kéo để di chuyển, bấm vào một chấm để đọc tọa độ.';
    render();
  });
  trackSelect.addEventListener('change',render);

  if (typeof openLaneV1MergeIndex === 'undefined') {
    catalog.textContent = 'Chưa có kết quả ghép cục bộ. Chạy node build-openlane-v1-merge.cjs để tạo dữ liệu.';
    group.disabled = segmentSelect.disabled = mode.disabled = true;
  } else {
    const {segments,duplicates} = openLaneV1MergeIndex;
    const count = segments.reduce((sum,row) => sum+row.frameCount,0);
    catalog.textContent = `Đã xử lý ${number(count)} frame duy nhất trong ${number(segments.length)} segment của gói V1 cục bộ. Bỏ qua ${number(duplicates)} mục test tham chiếu trùng. Mỗi segment có hệ tọa độ riêng; biểu đồ hiển thị các vạch 3D đã gộp theo segment.`;
    group.replaceChildren(new Option('Tất cả nhóm',''),...Object.entries(groupNames).map(([value,label]) => new Option(label,value)));
    chooseGroup();
  }
}
