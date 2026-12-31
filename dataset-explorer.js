'use strict';

{
  const byId = id => document.getElementById(id);
  const descriptions = {
    v2: {
      title: 'OpenLane-V2',
      intro: 'Đọc tim làn 3D, phần tử giao thông và đồ thị kết nối trên từng frame. Với Map Element Bucket, bạn còn có thể đọc từng đoạn làn và cặp biên trái–phải.',
      upload: 'Mở JSON trong thư mục info',
      accept: '.json',
      samples: ['Subset A · frame 1 · 7 camera', 'Subset B · frame 1 · 6 camera', 'Subset A · frame 2 · 7 camera', 'Subset A · frame 3 · 7 camera']
    },
    nuscenes: {
      title: 'nuScenes',
      intro: 'Xem bản đồ vector theo khu vực, liên kết token của một keyframe và vị trí camera hoặc LiDAR trong chuỗi sample → sample_data → calibration / pose.',
      upload: 'Mở map expansion JSON hoặc LiDAR .bin',
      accept: '.json,.bin',
      samples: ['mini · bản đồ quanh scene-0061', 'mini · LiDAR_TOP của keyframe đầu']
    },
    kit: {
      title: 'KITScenes',
      intro: 'Khảo sát Lanelet2 qua node, way và relation. Đọc riêng chuỗi pose, timestamp tham chiếu và calibration để biết dữ liệu cảm biến được tổ chức thế nào.',
      upload: 'Mở map.osm, origin.json, calib.json, poses.txt hoặc timestamp.reference.txt',
      accept: '.osm,.json,.txt',
      samples: ['Validation · bản đồ Lanelet2', 'Validation · quỹ đạo xe']
    }
  };
  const canvas = byId('explore-plot');
  const context = canvas.getContext('2d');
  const area = { left: 64, right: canvas.width - 24, top: 25, bottom: canvas.height - 43 };
  const middle = [(area.left + area.right) / 2, (area.top + area.bottom) / 2];
  const upload = byId('data-upload');
  const localSamples = typeof datasetSamples === 'undefined' ? null : datasetSamples;
  const sampleSelect = byId('data-sample');
  const sensorSelect = byId('explore-sensor');
  const imageFrames = byId('image-frame');
  const picture = byId('explore-photo');
  const pictureLabels = byId('explore-photo-labels');
  const labelToggle = byId('show-image-labels');
  const lineToggle = byId('show-image-lines');
  const manualImage = byId('explore-image');
  let current = 'v1';
  let data = null;
  let shown = new Set();
  let selected = null;
  let view = null;
  let fitted = null;
  let gesture = null;
  let revision = 0;
  let imageUrl = null;
  let imageMode = true;
  let activeSensors = [];
  let pictureMatches = false;
  const palette = {
    center: '#ffcf60', left: '#74dff5', right: '#9ceaa0', links: '#fb9ccb',
    lane: '#74dff5', lane_connector: '#fb9ccb', lane_divider: '#ffcf60', road_divider: '#f49466',
    road_segment: '#8c9ab5', ped_crossing: '#a9ea8c', walkway: '#c2aeff', stop_line: '#ffc4d6',
    carpark_area: '#f7d49e', traffic_light: '#fb9ccb', road_boundary: '#84acff'
  };

  function group(key, label, color, features, visible = true) {
    return { key, label, color, features, visible };
  }

  function vector(points) {
    return Array.isArray(points) ? points.filter(p => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1])) : [];
  }

  function field(parent, title, value) {
    return expandable(parent, title, JSON.stringify(value, null, 2));
  }

  const trafficAttributes = [
    'Chưa rõ', 'Đèn đỏ', 'Đèn xanh', 'Đèn vàng', 'Đi thẳng', 'Rẽ trái', 'Rẽ phải',
    'Cấm rẽ trái', 'Cấm rẽ phải', 'Quay đầu', 'Cấm quay đầu', 'Chếch trái', 'Chếch phải'
  ];

  function sensorEntries(frame, images = {}) {
    const lanes = frame.annotation.lane_segment ?? frame.annotation.lane_centerline;
    const centers = lanes.flatMap(lane => lane.centerline ?? lane.points ?? []);
    const flatCenterlines = centers.length > 0 && centers.every(point => point[2] === 0);
    return Object.entries(frame.sensor ?? {}).map(([name, sensor]) => {
      const front = name === 'CAM_FRONT' || name === 'ring_front_center';
      const labels = front ? frame.annotation.traffic_element ?? [] : [];
      const { rotation, translation } = sensor.extrinsic ?? {};
      const { K, distortion } = sensor.intrinsic ?? {};
      const canProject = isNumericMatrix(rotation,3,3) && Array.isArray(translation) &&
        isNumericMatrix(K,3,3) && Array.isArray(distortion) && distortion.every(value => value === 0);
      const lines = [];
      if (canProject) {
        for (const lane of lanes) {
          for (const points of [lane.centerline ?? lane.points,lane.left_laneline,lane.right_laneline]) {
            if (!Array.isArray(points)) continue;
            lines.push(points.map(point => {
              const offset = point.map((value, axis) => value - translation[axis]);
              const [x,y,z] = [0,1,2].map(axis => offset.reduce((sum,value,i) => sum + value*rotation[i][axis],0));
              return z > 0.5 ? [K[0][0]*x/z+K[0][2],K[1][1]*y/z+K[1][2]] : null;
            }));
          }
        }
      }
      return {
        name, record: { timestamp: frame.timestamp, pose: frame.pose, sensor, traffic_element: front ? labels : undefined },
        image: images[name], source: sensor.image_path,
        labelType: front ? 'Hộp 2D chỉ dẫn giao thông có sẵn trong JSON V2' : '',
        lines,
        projectionNote: flatCenterlines && lines.length
          ? 'Mọi điểm tim làn của frame này có z = 0 trong JSON. Nét vàng là hình chiếu của nhãn phẳng, có thể lệch khỏi mặt đường thật ở đoạn dốc hoặc đổi cao độ.'
          : '',
        boxes: labels.filter(row => Array.isArray(row.points))
          .map(row => ({ bounds: row.points.flat(), name: `${trafficAttributes[row.attribute] ?? 'Thuộc tính ' + row.attribute} · ${row.id}` }))
      };
    }).sort((a,b) => Number(['CAM_FRONT','ring_front_center'].includes(b.name)) - Number(['CAM_FRONT','ring_front_center'].includes(a.name)));
  }

  function fromV2(frame, source, images) {
    const ann = frame?.annotation;
    const lanes = ann?.lane_segment ?? ann?.lane_centerline;
    if (!Array.isArray(lanes)) throw new Error('Cần JSON info có annotation.lane_centerline hoặc annotation.lane_segment.');
    const isSegment = Array.isArray(ann.lane_segment);
    const laneKey = isSegment ? 'lane_segment' : 'lane_centerline';
    const laneLink = isSegment ? 'topology_lsls' : 'topology_lclc';
    const trafficLink = isSegment ? 'topology_lste' : 'topology_lcte';
    const centerlines = lanes.map(lane => vector(lane.centerline ?? lane.points));
    const centers = [], left = [], right = [], arrows = [];
    let edgeCount = 0;
    lanes.forEach((lane, index) => {
      const outgoing = [], traffic = [];
      (ann[laneLink]?.[index] ?? []).forEach((edge, to) => {
        if (edge !== 1 || !lanes[to]) return;
        const next = centerlines[to];
        outgoing.push({ index: to, id: lanes[to].id });
        edgeCount++;
        const from = centerlines[index];
        if (from.length && next.length) arrows.push({
          points: [from.at(-Math.min(3, from.length)), next[Math.min(2, next.length - 1)]],
          arrow: true, label: `${index} → ${to}`, record: { field: laneLink, row: index, column: to, value: 1 }
        });
      });
      (ann[trafficLink]?.[index] ?? []).forEach((edge, to) => {
        if (edge === 1 && ann.traffic_element?.[to]) traffic.push({ index: to, ...ann.traffic_element[to] });
      });
      const record = { index, ...lane, successors: outgoing, related_traffic_elements: traffic };
      const label = `${laneKey}[${index}] · ID ${lane.id ?? index}`;
      centers.push({ points: centerlines[index], label, record });
      left.push({ points: vector(lane.left_laneline), label: label + ' · biên trái', record });
      right.push({ points: vector(lane.right_laneline), label: label + ' · biên phải', record });
    });
    const areaTypes = [[1, 'ped_crossing', 'Vạch qua đường'], [2, 'road_boundary', 'Biên đường']];
    const layers = [group('center', 'Tim làn 3D (hình chiếu XY)', palette.center, centers)];
    if (isSegment) layers.push(group('left', 'Biên trái', palette.left, left), group('right', 'Biên phải', palette.right, right));
    layers.push(group('links', 'Kết nối có hướng', palette.links, arrows));
    for (const [category, key, label] of areaTypes) {
      const records = (ann.area ?? []).filter(item => item.category === category);
      if (records.length) layers.push(group(key, label, palette[key], records.map(record => ({
        points: vector(record.points), closed: category === 1, label, record
      }))));
    }
    return {
      source, layers,
      summary: `${lanes.length} ${laneKey} · ${edgeCount} liên kết ${laneLink} · ${ann.traffic_element?.length ?? 0} phần tử giao thông. ${isSegment ? 'Schema có cặp biên.' : 'Frame dùng schema tim làn.'}`,
      legend: 'Mặt phẳng XY của nhãn 3D. Mũi tên theo ma trận lane–lane. Hộp đèn và biển báo dùng tọa độ pixel, xem trong dữ liệu gốc.',
      challenge: 'Tắt lớp kết nối rồi bật lại. Chọn một tim làn và đối chiếu successors với hàng tương ứng trong ma trận topology.',
      fields: [
        ['Thông tin frame và pose', { version: frame.version, segment_id: frame.segment_id, meta_data: frame.meta_data, timestamp: frame.timestamp, pose: frame.pose }],
        ['annotation · nhãn và topology', ann],
        ['sensor · đường dẫn ảnh và calibration', frame.sensor]
      ],
      sensors: sensorEntries(frame, images),
      imageNote: 'Chọn từng camera. Ảnh trước có hộp 2D nếu frame gán nhãn đèn hoặc biển báo. Đường làn được chiếu lên ảnh khi calibration không khai báo méo ống kính; BEV dùng nhãn 3D của chính frame đó.'
    };
  }

  const nuLayers = {
    lane: 'Làn xe', lane_connector: 'Làn nối', lane_divider: 'Vạch chia làn',
    road_divider: 'Vạch phân đường', road_segment: 'Đoạn đường', ped_crossing: 'Vạch qua đường',
    walkway: 'Lối đi bộ', stop_line: 'Vạch dừng', carpark_area: 'Vùng đỗ xe', traffic_light: 'Đèn giao thông'
  };

  function fromNuMap(map, source, sample) {
    if (!Array.isArray(map?.node) || !Array.isArray(map.line) || !Array.isArray(map.polygon)) {
      throw new Error('Cần JSON Map Expansion có node, line và polygon. Map metadata map.json là một bảng khác.');
    }
    const index = rows => new Map(rows.map(row => [row.token, row]));
    const nodes = index(map.node), lines = index(map.line), polygons = index(map.polygon);
    const coordinate = tokens => vector((tokens ?? []).map(token => {
      const node = nodes.get(token);
      return node && [node.x, node.y];
    }));
    const layers = Object.entries(nuLayers).map(([key, label]) => group(key, label, palette[key],
      (map[key] ?? []).map(record => {
        const polygon = polygons.get(record.polygon_token);
        const line = lines.get(record.line_token);
        return {
          points: coordinate(polygon?.exterior_node_tokens ?? line?.node_tokens),
          holes: (polygon?.holes ?? []).map(hole => coordinate(hole.node_tokens)),
          closed: !!polygon, label: `${label} · ${record.token}`,
          record: { layer: key, record, geometry: polygon ?? line, connectivity: map.connectivity?.[record.token], arcline_path_3: map.arcline_path_3?.[record.token] }
        };
      }).filter(feature => feature.points.length),
      ['lane','lane_connector','lane_divider','road_divider','ped_crossing','stop_line'].includes(key)
    ));
    if (sample) {
      layers.push(group('ego', 'Pose xe tại thời điểm LiDAR', '#fff', [{ points: [sample.ego], label: 'Gốc xe trong bản đồ', record: sample.captures.find(c => c.sensor.channel === 'LIDAR_TOP').ego_pose }]));
      const boxes = sample.annotations.map(record => {
        const [x,y] = record.translation;
        const [width,length] = record.size;
        const [qw,qx,qy,qz] = record.rotation;
        const angle = Math.atan2(2*(qw*qz+qx*qy),1-2*(qy*qy+qz*qz));
        const c = Math.cos(angle), s = Math.sin(angle);
        const corners = [[1,1],[1,-1],[-1,-1],[-1,1]].map(([u,v]) =>
          [x+u*length*c/2-v*width*s/2, y+u*length*s/2+v*width*c/2]);
        return { points: corners, closed: true, label: `Đối tượng 3D · ${record.category_name}`, record };
      });
      layers.push(group('objects','Hộp đối tượng 3D trên XY','#b5f0b2',boxes,false));
    }
    return {
      source: source + (sample ? ' · trích các đối tượng giao với vùng quanh ego' : ''),
      summary: sample ? `${sample.scene.name} · ${sample.log.location} · ${sample.captures.length} cảm biến có keyframe trong mẫu.` : 'Bản đồ khu vực đã nạp. Bật hoặc tắt từng lớp để khảo sát.',
      layers, focus: sample?.ego, radius: sample ? 85 : undefined,
      legend: 'XY bản đồ khu vực, theo mét. Đường và polygon được giải từ token; bấm một đối tượng để xem record, geometry và kết nối nếu có.',
      challenge: 'Chọn một làn rồi lần theo polygon_token → exterior_node_tokens. Với lane connector, xem incoming/outgoing trong connectivity.',
      fields: [
        ['Số phần tử theo lớp', Object.fromEntries(layers.map(layer => [layer.key, sample && layer.key in sample.mapTotals ? { trong_mau: layer.features.length, toan_khu_vuc: sample.mapTotals[layer.key] } : layer.features.length]))],
        ['Ví dụ node / line / polygon', { node: map.node[0], line: map.line[0], polygon: map.polygon[0] }],
        ...(sample ? [['scene → sample → log', { scene: sample.scene, sample: sample.sample, log: sample.log }]] : [])
      ],
      sensors: sample ? nuSensors(sample) : [],
      cameraFrames: sample ? nuCameraFrames(sample) : [],
      imageNote: 'Mỗi ảnh lấy theo sample_data của một keyframe. Hộp 3D đối tượng được chiếu sang camera bằng ego_pose, calibrated_sensor và camera_intrinsic. Bản đồ khu vực nằm ở mục tham chiếu.'
    };
  }

  function nuSensors(sample) {
    return sample.captures.map(record => ({
      name: record.sensor.channel, record, source: record.sample_data.filename,
      image: record.sensor.modality === 'camera' ? 'nuScenes/' + record.sample_data.filename : null
    }));
  }

  function rotateVector(quaternion, vector) {
    const [w,x,y,z] = quaternion;
    const [a,b,c] = vector;
    const tx = 2*(y*c-z*b), ty = 2*(z*a-x*c), tz = 2*(x*b-y*a);
    return [a+w*tx+y*tz-z*ty,b+w*ty+z*tx-x*tz,c+w*tz+x*ty-y*tx];
  }

  function relativePoint(transform, point) {
    const [w,x,y,z] = transform.rotation;
    const local = point.map((value,index) => value-transform.translation[index]);
    return rotateVector([w,-x,-y,-z],local);
  }

  function nuImageBoxes(annotations, capture) {
    const K = capture.calibrated_sensor.camera_intrinsic;
    if (!K?.length) return [];
    const boxes = [];
    for (const record of annotations) {
      const [width,length,height] = record.size;
      const projected = [];
      for (const u of [-1,1]) for (const v of [-1,1]) for (const w of [-1,1]) {
        const world = rotateVector(record.rotation,[u*length/2,v*width/2,w*height/2])
          .map((value,index) => value+record.translation[index]);
        const [x,y,z] = relativePoint(capture.calibrated_sensor,relativePoint(capture.ego_pose,world));
        if (z > 0.1) projected.push([K[0][0]*x/z+K[0][2],K[1][1]*y/z+K[1][2]]);
      }
      if (projected.length !== 8) continue;
      const xs = projected.map(([x]) => x), ys = projected.map(([,y]) => y);
      const bounds = [Math.max(0,Math.min(...xs)),Math.max(0,Math.min(...ys)),
        Math.min(capture.sample_data.width,Math.max(...xs)),Math.min(capture.sample_data.height,Math.max(...ys))];
      if (bounds[2]-bounds[0] < 2 || bounds[3]-bounds[1] < 2) continue;
      boxes.push({ bounds, name: record.category_name, record });
    }
    return boxes;
  }

  function nuCameraFrames(sample) {
    return (sample.cameraFrames ?? []).map((frame,index) => ({
      name: `Frame ${index + 1} · ${frame.sample.timestamp}`,
      sensors: nuSensors(frame).map((item,index) => {
        const capture = frame.captures[index];
        const boxes = nuImageBoxes(frame.annotations ?? [],capture);
        return { ...item, boxes, labelType: 'Hộp 2D chiếu từ đối tượng 3D',
          record: { ...item.record, sample_timestamp: frame.sample.timestamp, visible_annotations: boxes.map(box => box.record) } };
      }).sort((a,b) => Number(b.name === 'CAM_FRONT') - Number(a.name === 'CAM_FRONT'))
    }));
  }

  function fromLidar(points, count, source, sample) {
    return {
      source, summary: `${points.length.toLocaleString('vi')} điểm hiển thị trên ${count.toLocaleString('vi')} điểm.`,
      layers: [group('points', 'Điểm LiDAR', '#79d9ee', points.map((point, i) => ({ points: [point], label: `Điểm hiển thị ${i}`, record: { xyz: point } })))],
      legend: 'Hệ LiDAR, XY theo mét. Các điểm được lấy thưa và chiếu xuống mặt phẳng, giữ z trong dữ liệu điểm.',
      challenge: 'So sánh tọa độ điểm LiDAR với translation và rotation của calibrated_sensor. Đó là biến đổi sensor → ego.',
      fields: sample ? [['Keyframe / scene', { sample: sample.sample, scene: sample.scene }]] : [],
      sensors: sample ? nuSensors(sample) : [],
      cameraFrames: sample ? nuCameraFrames(sample) : [],
      imageNote: 'Ảnh và metadata theo từng camera. Chế độ BEV của mẫu LiDAR này hiển thị phép chiếu XY của một lần quét.'
    };
  }

  function xmlTags(node) {
    return Object.fromEntries([...node.children].filter(child => child.localName === 'tag')
      .map(child => [child.getAttribute('k'), child.getAttribute('v')]));
  }

  function fromKit(input, mode) {
    const poseRows = (input.poses ?? '').split(/\r?\n/).map(line => line.trim().split(/\s+/).map(Number))
      .filter(row => row.length === 8 && row.every(Number.isFinite));
    const timestamps = (input.timestamps ?? '').trim().split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite);
    const layers = [];
    const fields = [];
    let summary = '';
    let legend = '';
    if (mode === 'poses' && poseRows.length) {
      const record = row => ({ timestamp_s: row[0], translation: row.slice(1,4), quaternion_xyzw: row.slice(4) });
      const points = poseRows.map((row, i) => ({ points: [row.slice(1,4)], label: `Pose ${i}`, record: record(row) }));
      layers.push(group('track', 'Quỹ đạo xe', '#ffcf60', [{ points: points.map(point => point.points[0]), label: 'Quỹ đạo xe', record: { poses: points.length } }, ...points]));
      summary = `${poseRows.length} pose · ${timestamps.length} timestamp tham chiếu.`;
      legend = 'XY hệ world của poses.txt, theo mét. Bấm một điểm để đọc timestamp, translation và quaternion.';
    } else if (input.osm) {
      const xml = new DOMParser().parseFromString(input.osm, 'application/xml');
      if (xml.querySelector('parsererror') || xml.documentElement.localName !== 'osm') throw new Error('File cần là XML Lanelet2 .osm hợp lệ.');
      const read = tag => [...xml.documentElement.children].filter(node => node.localName === tag);
      const nodes = new Map(read('node').map(node => {
        const tags = xmlTags(node);
        const record = { id: node.getAttribute('id'), lat: Number(node.getAttribute('lat')), lon: Number(node.getAttribute('lon')), tags };
        return [record.id, record];
      }));
      const first = nodes.values().next().value;
      if (!first) throw new Error('File OSM không có node để vẽ.');
      const latitude = input.origin?.latitude ?? first.lat;
      const longitude = input.origin?.longitude ?? first.lon;
      const radians = Math.PI / 180;
      const point = n => [(n.lon - longitude) * radians * 6378137 * Math.cos(latitude * radians), (n.lat - latitude) * radians * 6378137];
      const ways = new Map(read('way').map(way => {
        const id = way.getAttribute('id');
        const refs = [...way.children].filter(element => element.localName === 'nd').map(element => element.getAttribute('ref'));
        return [id, { id, refs, tags: xmlTags(way), points: vector(refs.map(ref => nodes.has(ref) ? point(nodes.get(ref)) : null)) }];
      }));
      const relations = read('relation').map(relation => ({
        id: relation.getAttribute('id'), tags: xmlTags(relation),
        members: [...relation.children].filter(element => element.localName === 'member').map(member =>
          Object.fromEntries(['type','ref','role'].map(key => [key, member.getAttribute(key)])))
      }));
      const lanelets = relations.filter(row => row.tags.type === 'lanelet');
      const laneletFeature = lanelet => {
        const boundaries = lanelet.members.filter(member => ['left','right'].includes(member.role)).map(member => ways.get(member.ref)).filter(Boolean);
        return { parts: boundaries.map(way => way.points), label: `Lanelet ${lanelet.id} · ${lanelet.tags.subtype ?? 'không có subtype'}`,
          record: { relation: lanelet, ways: boundaries.map(({points, ...way}) => way), first_node: nodes.get(boundaries[0]?.refs[0]) } };
      };
      const roadWays = [...ways.values()].filter(way => way.points.length).map(way => ({
        points: way.points, label: `Way ${way.id} · ${way.tags.type ?? 'không có type'}`,
        record: { id: way.id, tags: way.tags, node_refs: way.refs, first_node: nodes.get(way.refs[0]) }
      }));
      layers.push(
        group('ways', 'Way / đường biên', '#8496b1', roadWays),
        group('lanelets', 'Relation lanelet', '#74dff5', lanelets.filter(row => row.tags.subtype !== 'crosswalk').map(laneletFeature)),
        group('crosswalk', 'Lanelet crosswalk', '#a9ea8c', lanelets.filter(row => row.tags.subtype === 'crosswalk').map(laneletFeature))
      );
      const crosswalkCount = lanelets.filter(row => row.tags.subtype === 'crosswalk').length;
      summary = `${nodes.size} node · ${ways.size} way · ${lanelets.length} lanelet · ${crosswalkCount} lanelet crosswalk.`;
      legend = 'Bản đồ xấp xỉ theo mét từ lat/lon, x hướng Đông và y hướng Bắc. Chế độ quỹ đạo dùng hệ world trong poses.txt để đọc pose riêng.';
      fields.push(['Ví dụ node → way → relation', { node: first, way: roadWays[0]?.record, lanelet: lanelets[0], regulatory_element: relations.find(row => row.tags.type === 'regulatory_element') }]);
    } else {
      summary = 'Đã mở metadata. Chọn map.osm để xem hình học hoặc poses.txt để vẽ quỹ đạo.';
    }
    if (input.origin) fields.push(['maps/origin.json', input.origin]);
    if (input.calibration) fields.push(['calibration/calib.json · T_to_reference', input.calibration]);
    if (poseRows.length) fields.push(['poses.txt · thời gian, xyz và quaternion xyzw', { count: poseRows.length, rows: poseRows }]);
    if (timestamps.length) fields.push(['timestamp.reference.txt · giây', { count: timestamps.length, first: timestamps[0], last: timestamps.at(-1), timestamps }]);
    if (input.release) fields.push(['dataset_info.json · thông tin bản phát hành', input.release]);
    const cameraFrames = (input.cameraFrames ?? []).map(frame => ({
      name: `Frame ${frame.index + 1} · t tham chiếu ${frame.timestamp_reference_s} s`,
      sensors: [{
        name: 'camera_ring_front', image: frame.image, source: frame.labelSource,
        labelType: 'Hộp đối tượng SeamSeg do mô hình sinh',
        boxes: frame.labels.instances.map(row => ({ bounds: row.bbox, name: `class ${row.class}` })),
        record: {
          frame_index: frame.index, timestamp_reference_s: frame.timestamp_reference_s, pose_row: frame.pose,
          calibration: input.calibration?.camera_ring_front, annotation: frame.labels
        }
      }]
    }));
    return {
      source: input.source, summary, legend, layers, fields,
      challenge: mode === 'poses' ? 'Chọn một điểm để đọc pose và đối chiếu timestamp tham chiếu.' : 'Chọn một lanelet và lần theo member role=left/right đến way, rồi đến node lat/lon.',
      cameraFrames,
      imageNote: 'Ảnh camera_ring_front ghép theo image_info.rel_path trong nhãn SeamSeg. Hộp hiển thị là nhãn đối tượng do mô hình sinh. Lanelet2 là bản đồ tham chiếu riêng.',
      sensors: input.calibration ? Object.entries(input.calibration).filter(([, record]) => typeof record === 'object' && record)
        .map(([name, record]) => ({ name, record, image: name === 'camera_base_front_center' ? input.image : null }))
        .sort((a,b) => Number(!!b.image) - Number(!!a.image)) : []
    };
  }

  function loadSample() {
    if (!localSamples) return;
    ++revision;
    upload.value = '';
    const value = Number(sampleSelect.value);
    if (current === 'v2') {
      const frame = localSamples.v2[value];
      show(fromV2(frame.data, frame.source, frame.images));
    } else if (current === 'nuscenes') {
      const item = localSamples.nuscenes;
      show(value === 0 ? fromNuMap(item.map, item.source, item)
        : fromLidar(item.lidarPoints, item.lidarCount, 'nuScenes/' + item.captures.find(c => c.sensor.channel === 'LIDAR_TOP').sample_data.filename, item));
    } else if (current === 'kit') {
      show(fromKit(localSamples.kit, value === 0 ? 'map' : 'poses'));
    }
  }

  async function openFiles(files) {
    if (current === 'v2') {
      const file = files[0];
      const raw = await file.text();
      const frame = JSON.parse(raw);
      frame.timestamp = raw.match(/"timestamp"\s*:\s*(\d+)/)?.[1] ?? frame.timestamp;
      return fromV2(frame, file.name);
    }
    if (current === 'nuscenes') {
      const file = files[0];
      if (!file.name.toLowerCase().endsWith('.bin')) return fromNuMap(JSON.parse(await file.text()), file.name);
      const bin = new DataView(await file.arrayBuffer());
      if (!bin.byteLength || bin.byteLength % 20) throw new Error('LiDAR nuScenes cần các bản ghi 5 số float32 (20 byte mỗi điểm).');
      const count = bin.byteLength / 20;
      const stride = Math.max(1, Math.ceil(count / 6000));
      const points = [];
      for (let off = 0; off < bin.byteLength; off += stride * 20) {
        const point = [0,4,8].map(delta => bin.getFloat32(off + delta, true));
        if (point.every(Number.isFinite)) points.push(point);
      }
      return fromLidar(points, count, file.name);
    }
    const input = { source: files.map(file => file.name).join(' · ') };
    for (const file of files) {
      const name = file.name.toLowerCase();
      if (name.endsWith('.osm')) input.osm = await file.text();
      if (name === 'origin.json') input.origin = JSON.parse(await file.text());
      if (name === 'calib.json') input.calibration = JSON.parse(await file.text());
      if (name === 'poses.txt') input.poses = await file.text();
      if (name === 'timestamp.reference.txt') input.timestamps = await file.text();
    }
    if (Object.keys(input).length === 1) throw new Error('Chọn file OSM hoặc một trong các tệp metadata KITScenes được liệt kê.');
    return fromKit(input, input.osm ? 'map' : 'poses');
  }

  function parts(feature) {
    return feature.parts ?? [feature.points, ...(feature.holes ?? [])];
  }

  function fit() {
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const layer of data.layers) for (const feature of layer.features) {
      for (const part of parts(feature)) for (const [x,y] of part) {
        bounds[0] = Math.min(bounds[0],x); bounds[2] = Math.max(bounds[2],x);
        bounds[1] = Math.min(bounds[1],y); bounds[3] = Math.max(bounds[3],y);
      }
    }
    const [minX,minY,maxX,maxY] = bounds;
    if (!Number.isFinite(minX)) return null;
    const [x,y] = data.focus ?? [(minX + maxX)/2, (minY + maxY)/2];
    const span = data.radius ? data.radius * 2 : null;
    const scale = 0.92 * Math.min((area.right-area.left)/Math.max(1,span ?? maxX-minX),
      (area.bottom-area.top)/Math.max(1,span ?? maxY-minY));
    return { x: middle[0] - x * scale, y: middle[1] + y * scale, scale };
  }

  function pixel([x,y]) {
    return [view.x + x * view.scale, view.y - y * view.scale];
  }

  function plotPath(points, closed) {
    const [[x,y], ...rest] = points.map(pixel);
    context.moveTo(x,y);
    for (const point of rest) context.lineTo(...point);
    if (closed) context.closePath();
  }

  function drawFeature(feature, color, active) {
    context.strokeStyle = context.fillStyle = color;
    context.lineWidth = active ? 3 : 1.3;
    context.beginPath();
    for (const part of parts(feature)) {
      if (part.length === 1) {
        const [x,y] = pixel(part[0]);
        const radius = active ? 5 : 2;
        context.moveTo(x + radius,y);
        context.arc(x,y,radius,0,Math.PI*2);
        context.fill();
      } else if (part.length > 1) plotPath(part, feature.closed);
    }
    if (feature.closed) {
      context.globalAlpha = active ? 0.46 : 0.17;
      context.fill('evenodd');
      context.globalAlpha = 1;
    }
    context.stroke();
    if (feature.arrow) {
      const [a,b] = feature.points.map(pixel);
      const angle = Math.atan2(b[1]-a[1],b[0]-a[0]);
      context.beginPath();
      for (const offset of [-0.5,0.5]) {
        context.moveTo(...b);
        context.lineTo(b[0] - 8*Math.cos(angle+offset), b[1] - 8*Math.sin(angle+offset));
      }
      context.stroke();
    }
  }

  function draw() {
    if (!view) return;
    context.fillStyle = '#182333';
    context.fillRect(0,0,canvas.width,canvas.height);
    const target = 67 / view.scale;
    const step = 10 ** Math.ceil(Math.log10(target / 2));
    context.font = '13px system-ui';
    function tick(value, horizontal) {
      const [x,y] = pixel(horizontal ? [0,value] : [value,0]);
      context.strokeStyle = value === 0 ? '#8c9cb0' : '#35465b';
      context.lineWidth = 1;
      context.beginPath();
      if (horizontal) { context.moveTo(area.left,y); context.lineTo(area.right,y); }
      else { context.moveTo(x,area.top); context.lineTo(x,area.bottom); }
      context.stroke();
      context.fillStyle = '#e3ebf5';
      context.textAlign = horizontal ? 'right' : 'center';
      const text = value.toFixed(Math.max(0, -Math.floor(Math.log10(step))));
      context.fillText(text,horizontal ? area.left-5 : x,horizontal ? y+4 : area.bottom+17);
    }
    const lowX = Math.ceil((area.left - view.x) / view.scale / step);
    const highX = Math.floor((area.right - view.x) / view.scale / step);
    const lowY = Math.ceil((view.y - area.bottom) / view.scale / step);
    const highY = Math.floor((view.y - area.top) / view.scale / step);
    for (let i=lowX; i<=highX; i++) tick(i*step,false);
    for (let i=lowY; i<=highY; i++) tick(i*step,true);
    context.textAlign = 'left';
    context.fillText('Y (m)',area.left,17);
    context.fillText('X (m)',area.right-32,canvas.height-7);
    context.save();
    context.beginPath();
    context.rect(area.left,area.top,area.right-area.left,area.bottom-area.top);
    context.clip();
    for (const layer of data.layers) {
      if (!shown.has(layer.key)) continue;
      for (const feature of layer.features) if (feature !== selected) drawFeature(feature,layer.color,false);
    }
    if (selected) drawFeature(selected,'#fff',true);
    context.restore();
  }

  function hitDistance(position, path, closed) {
    let best = Infinity;
    let inside = false;
    const [x,y] = position;
    if (path.length === 1) return Math.hypot(x-path[0][0],y-path[0][1]);
    for (let i=closed ? 0 : 1; i<path.length; i++) {
      const [ax,ay] = path[(i+path.length-1)%path.length];
      const [bx,by] = path[i];
      if (closed && (ay>y) !== (by>y) && x < (bx-ax)*(y-ay)/(by-ay)+ax) inside = !inside;
      const dx=bx-ax, dy=by-ay;
      const fraction = dx || dy ? Math.max(0, Math.min(1, ((x-ax)*dx + (y-ay)*dy)/(dx*dx+dy*dy))) : 0;
      best = Math.min(best, Math.hypot(x-ax-fraction*dx,y-ay-fraction*dy));
    }
    return inside ? Math.min(best,8) : best;
  }

  function selectFeature(position) {
    let nearest = 11;
    selected = null;
    for (const layer of data.layers) {
      if (!shown.has(layer.key)) continue;
      for (const feature of layer.features) for (const path of parts(feature)) {
        const distance = hitDistance(position,path.map(pixel),feature.closed);
        if (distance <= nearest) { nearest=distance; selected=feature; }
      }
    }
    showFeature();
    draw();
  }

  function showFeature() {
    const panel = byId('feature-info');
    panel.textContent = selected ? selected.label : data.challenge;
    if (selected) field(panel,'Xem các trường của đối tượng',selected.record).open = true;
  }

  function clearImage() {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = null;
    picture.hidden = true;
    pictureLabels.hidden = true;
    pictureMatches = false;
    picture.removeAttribute('src');
  }

  function drawImageLabels() {
    const sensor = activeSensors[Number(sensorSelect.value)];
    pictureLabels.hidden = true;
    const boxes = labelToggle.checked ? sensor?.boxes : null;
    const lines = lineToggle.checked ? sensor?.lines : null;
    if (!pictureMatches || !picture.naturalWidth || !(boxes?.length || lines?.length)) return;
    pictureLabels.width = picture.naturalWidth;
    pictureLabels.height = picture.naturalHeight;
    const ctx = pictureLabels.getContext('2d');
    const size = Math.max(12,pictureLabels.width/85);
    ctx.lineWidth = size/7;
    ctx.strokeStyle = '#ffcf60';
    for (const line of lines ?? []) {
      let started = false;
      ctx.beginPath();
      for (const point of line) {
        if (!point?.every(Number.isFinite)) { started = false; continue; }
        if (started) ctx.lineTo(...point); else ctx.moveTo(...point);
        started = true;
      }
      ctx.stroke();
    }
    ctx.strokeStyle = '#6debef';
    ctx.font = `${size}px system-ui`;
    for (const box of boxes ?? []) {
      const [x0,y0,x1,y1] = box.bounds ?? [];
      if (![x0,y0,x1,y1].every(Number.isFinite) || x1<=x0 || y1<=y0) continue;
      ctx.strokeRect(x0,y0,x1-x0,y1-y0);
      const y = y0 < size+4 ? y0+size+4 : y0;
      const title = box.name ?? '';
      ctx.fillStyle = '#182333';
      ctx.fillRect(x0,y-size-4,ctx.measureText(title).width+8,size+4);
      ctx.fillStyle = '#eafafa';
      ctx.fillText(title,x0+4,y-2);
    }
    pictureLabels.hidden = false;
  }

  function selectSensor() {
    clearImage();
    manualImage.value = '';
    byId('sensor-record')?.remove();
    const sensor = activeSensors[Number(sensorSelect.value)];
    byId('image-labels-toggle').hidden = !sensor?.boxes?.length;
    byId('image-lines-toggle').hidden = !sensor?.lines?.length;
    const projectionNote = byId('lane-projection-note');
    projectionNote.textContent = sensor?.projectionNote ?? '';
    projectionNote.hidden = !sensor?.projectionNote;
    byId('sensor-status').textContent = sensor ? sensor.source ?? sensor.name : 'Chọn ảnh JPG/PNG nếu bạn có ảnh của frame này.';
    if (!sensor) return;
    if (sensor.labelType) byId('sensor-status').textContent += ` · ${sensor.labelType} · ${sensor.boxes?.length ?? 0} hộp`;
    if (sensor.lines?.length) byId('sensor-status').textContent += ' · Nét vàng là đường làn 3D chiếu lên ảnh';
    if (sensor.image) {
      pictureMatches = true;
      picture.hidden = false;
      picture.src = sensor.image;
    }
    const record = field(byId('sensor-view'),'Metadata và nhãn của ảnh đang chọn',sensor.record);
    record.id = 'sensor-record';
    if (sensor.record.sample_data) {
      const delta = sensor.record.sample_data.timestamp - (sensor.record.sample_timestamp ?? data.sampleTime);
      if (Number.isFinite(delta)) byId('sensor-status').textContent += ` · lệch ${(delta/1000).toFixed(1)} ms so với timestamp của sample`;
    }
  }

  function selectImageFrame() {
    const camera = activeSensors[Number(sensorSelect.value)]?.name;
    activeSensors = data.cameraFrames?.[Number(imageFrames.value)]?.sensors ?? data.sensors;
    sensorSelect.replaceChildren(...activeSensors.map((sensor,index) => new Option(sensor.name,index)));
    sensorSelect.disabled = !activeSensors.length;
    const keep = activeSensors.findIndex(sensor => sensor.name === camera);
    if (keep >= 0) sensorSelect.value = String(keep);
    selectSensor();
  }

  function showImageMode(value) {
    imageMode = value;
    byId('sensor-view').hidden = !value;
    byId('explore-map-view').hidden = value;
    byId('show-images').setAttribute('aria-pressed',String(value));
    byId('show-map').setAttribute('aria-pressed',String(!value));
    if (!value) draw();
  }

  function show(model) {
    data = model;
    selected = null;
    gesture = null;
    if (current === 'nuscenes' && model.sensors.length && localSamples) {
      data.sampleTime = localSamples.nuscenes.sample.timestamp;
    }
    byId('explore-status').textContent = data.summary;
    byId('explore-source').textContent = data.source;
    byId('explore-legend').textContent = data.legend ?? '';
    byId('explore-legend').hidden = !data.legend;
    const fields = byId('explore-fields');
    fields.replaceChildren();
    for (const [name,value] of data.fields) if (value !== undefined) field(fields,name,value);
    const layers = byId('feature-layers');
    layers.replaceChildren();
    shown = new Set(data.layers.filter(layer => layer.visible).map(layer => layer.key));
    for (const layer of data.layers) {
      if (!layer.features.length) continue;
      const label = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = shown.has(layer.key);
      check.style.accentColor = layer.color;
      label.append(check, `${layer.label} (${layer.features.length})`);
      layers.append(label);
      check.addEventListener('change',() => {
        if (check.checked) shown.add(layer.key); else shown.delete(layer.key);
        if (!check.checked && layer.features.includes(selected)) { selected = null; showFeature(); }
        draw();
      });
    }
    fitted = fit();
    view = fitted && { ...fitted };
    byId('plot-controls').hidden = canvas.hidden = !view;
    if (view) draw();
    showFeature();
    activeSensors = [];
    imageFrames.replaceChildren(...(data.cameraFrames ?? []).map((frame,index) => new Option(frame.name,index)));
    byId('image-frame-label').hidden = !data.cameraFrames?.length;
    byId('image-view-note').textContent = data.imageNote ?? 'Chế độ này hiển thị từng ảnh. Có thể chọn thêm JPG hoặc PNG từ máy.';
    selectImageFrame();
    showImageMode(view && !activeSensors.length ? false : imageMode);
  }

  function pointer(event) {
    const rect = canvas.getBoundingClientRect();
    return [(event.clientX-rect.left)*canvas.width/rect.width,(event.clientY-rect.top)*canvas.height/rect.height];
  }

  function zoom(factor, [x,y]) {
    if (!view) return;
    const scale = Math.max(fitted.scale/2,Math.min(fitted.scale*128,view.scale*factor));
    const ratio = scale/view.scale;
    view = { x: x+(view.x-x)*ratio, y: y+(view.y-y)*ratio, scale };
    draw();
  }

  function compare() {
    const panel = byId('comparison-content');
    panel.innerHTML = `
      <p>Cả bốn bộ đều giúp khảo sát cảnh đường bộ, nhưng dùng đơn vị dữ liệu khác nhau: đường vạch, tim hoặc đoạn làn, bản đồ khu vực và quan hệ Lanelet2. Hãy đối chiếu <strong>hình học</strong>, <strong>quan hệ</strong> và <strong>metadata cảm biến</strong> riêng.</p>
      <div class="table-scroll"><table class="comparison">
        <thead><tr><th>Bộ dữ liệu</th><th>Biểu diễn bản đồ và phần tử có sẵn</th><th>Cảm biến, pose và thời gian</th><th>Ưu điểm và giới hạn khi khảo sát</th></tr></thead>
        <tbody>
          <tr><th>OpenLane V1</th><td>Polyline vạch và mép đường theo frame. Có uv, xyz, loại vạch và track_id.</td><td>Ảnh camera trước, intrinsic/extrinsic; cả ba JSON cục bộ có pose. Ghép đúng ảnh bằng file_path.</td><td>Dễ học từ ảnh sang BEV. Ghép cặp biên, tính tim làn và suy ra topology cần thêm bước xử lý.</td></tr>
          <tr><th>OpenLane-V2</th><td>Tim làn 3D, topology làn–làn và làn–phần tử giao thông. Map Element Bucket thêm đoạn làn có hai biên, vạch qua đường và biên đường.</td><td>Ảnh đa camera, calibration mỗi camera, pose và timestamp frame. Xem đường dẫn ảnh trong sensor.</td><td>Phù hợp để học nhãn theo frame và đồ thị. Mẫu cục bộ đang khảo sát dùng lane_centerline; cần đúng gói Map Element Bucket để thấy biên trái/phải.</td></tr>
          <tr><th>nuScenes</th><td>Map Expansion theo khu vực. Lớp lane, lane_connector, divider, crosswalk và lớp khác qua token; connectivity cho nối làn.</td><td>Camera, LiDAR và radar. sample_data liên kết tới calibration và ego_pose; mốc thời gian được ghi riêng theo mẫu cảm biến.</td><td>Dễ học ghép nhiều cảm biến và cắt bản đồ quanh ego. Cần nối các bảng token, kiểm tra timestamp và xác định vị trí bản đồ tương ứng.</td></tr>
          <tr><th>KITScenes</th><td>Lanelet2 XML. Node giữ lat/lon và có thể có cao độ; way nối node; relation ghép hai biên hoặc tham chiếu phần tử quy định.</td><td>Nhiều camera, LiDAR, radar và GNSS/INS. Scene mẫu có calibration, poses.txt và timestamp.reference.txt.</td><td>Hữu ích để học cấu trúc Lanelet2 và dữ liệu đa cảm biến. Hiển thị địa lý cần hiểu phép chiếu; ghép pose với bản đồ cần cùng hệ tọa độ.</td></tr>
        </tbody>
      </table></div>
      <h3>Bài đối chiếu trên mẫu thật</h3>
      <ol>
        <li><strong>V1 → V2:</strong> Mở hai vạch trong BEV V1, rồi chọn tim làn trong V2. Đối chiếu track_id với successors: một trường theo dõi một đường qua frame, trường còn lại mô tả làn nối tiếp.</li>
        <li><strong>V2 → nuScenes:</strong> Tìm một làn nối ở hai bộ. So sánh phần tử gán nhãn theo frame với record lane_connector và connectivity trong bản đồ khu vực.</li>
        <li><strong>nuScenes → KITScenes:</strong> Lần theo polygon_token đến node trên nuScenes. Sau đó chọn một lanelet trong KITScenes và tìm role left/right, way và node. Ghi thêm pose, calibration và mốc thời gian mà mỗi bộ cung cấp.</li>
      </ol>
      <p><a href="https://github.com/OpenDriveLab/OpenLane/blob/main/anno_criterion/Lane/README.md">Schema OpenLane V1</a> ·
        <a href="https://github.com/OpenDriveLab/OpenLane-V2/blob/master/data/README.md">Schema OpenLane-V2</a> ·
        <a href="https://www.nuscenes.org/public/tutorials/map_expansion_tutorial.html">nuScenes Map Expansion</a> ·
        <a href="https://github.com/nutonomy/nuscenes-devkit/blob/master/docs/schema_nuscenes.md">Schema nuScenes</a> ·
        <a href="https://github.com/KIT-MRT/kitscenes/blob/main/docs/conventions.md">Quy ước KITScenes</a></p>
    `;
  }

  function switchDataset(key) {
    current = key;
    imageMode = true;
    ++revision;
    byId('explorer-v1').hidden = key !== 'v1';
    byId('explorer-dataset').hidden = key === 'v1' || key === 'compare';
    byId('explorer-compare').hidden = key !== 'compare';
    document.querySelectorAll('[data-dataset]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.dataset === key)));
    if (key === 'v1' || key === 'compare') return;
    const info = descriptions[key];
    byId('explore-title').textContent = info.title;
    byId('explore-intro').textContent = info.intro;
    byId('data-upload-label').textContent = info.upload;
    upload.accept = info.accept;
    upload.multiple = key === 'kit';
    sampleSelect.replaceChildren(...info.samples.map((name,index) => new Option(name,index)));
    if (localSamples) {
      loadSample();
    } else {
      upload.value = '';
      show({
        summary: 'Chọn tệp từ máy để bắt đầu khảo sát.',
        source: '',
        fields: [],
        layers: [],
        sensors: []
      });
    }
  }

  document.querySelectorAll('[data-dataset]').forEach(button =>
    button.addEventListener('click', () => switchDataset(button.dataset.dataset)));
  sampleSelect.addEventListener('change',loadSample);
  byId('reload-data-sample').addEventListener('click',loadSample);
  upload.addEventListener('change', async () => {
    if (!upload.files.length) return;
    const request = ++revision;
    try {
      const model = await openFiles([...upload.files]);
      if (request === revision) show(model);
    } catch (error) {
      if (request === revision) byId('explore-status').textContent = `Lỗi đọc file: ${error.message}`;
    }
  });
  sensorSelect.addEventListener('change',selectSensor);
  imageFrames.addEventListener('change',selectImageFrame);
  byId('show-images').addEventListener('click',() => showImageMode(true));
  byId('show-map').addEventListener('click',() => showImageMode(false));
  labelToggle.addEventListener('change',drawImageLabels);
  lineToggle.addEventListener('change',drawImageLabels);
  picture.addEventListener('load',drawImageLabels);
  manualImage.addEventListener('change',() => {
    const file = manualImage.files[0];
    if (!file) return;
    clearImage();
    const sensor = activeSensors[Number(sensorSelect.value)];
    pictureMatches = sensor?.source?.split(/[\\/]/).at(-1) === file.name;
    imageUrl = URL.createObjectURL(file);
    picture.hidden = false;
    picture.src = imageUrl;
    byId('sensor-status').textContent = `Ảnh chọn từ máy: ${file.name}${pictureMatches && sensor.labelType ? ` · ${sensor.labelType}` : ''}`;
  });
  picture.addEventListener('error', () => {
    picture.hidden = true;
    pictureLabels.hidden = true;
    byId('sensor-status').textContent += ' · Không đọc được ảnh theo đường dẫn mẫu.';
  });
  canvas.addEventListener('wheel', event => {
    if (!view) return;
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1.22 : 1/1.22,pointer(event));
  }, { passive: false });
  canvas.addEventListener('pointerdown', event => {
    if (!view || event.button !== 0 || gesture) return;
    gesture = { id: event.pointerId, start: pointer(event), x: view.x, y: view.y, moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId || !view) return;
    const [x,y] = pointer(event);
    const dx = x-gesture.start[0], dy = y-gesture.start[1];
    if (!gesture.moved && Math.hypot(dx,dy)<4) return;
    gesture.moved = true;
    view.x = gesture.x+dx;
    view.y = gesture.y+dy;
    draw();
  });
  canvas.addEventListener('pointerup',event => {
    if (gesture?.id !== event.pointerId) return;
    const [x,y] = pointer(event);
    if (!gesture.moved && x >= area.left && x <= area.right && y >= area.top && y <= area.bottom) selectFeature([x,y]);
    gesture = null;
  });
  canvas.addEventListener('lostpointercapture',event => { if (gesture?.id === event.pointerId) gesture = null; });
  byId('explore-plus').addEventListener('click',()=>zoom(1.5,middle));
  byId('explore-minus').addEventListener('click',()=>zoom(1/1.5,middle));
  byId('explore-reset').addEventListener('click',()=> { view = { ...fitted }; draw(); });

  const v1Sample = byId('v1-local-sample');
  byId('data-sample-label').hidden = !localSamples;
  byId('reload-data-sample').hidden = !localSamples;
  v1Sample.hidden = !localSamples;
  v1Sample.addEventListener('click', async () => {
    if (!localSamples) return;
    labelRevision++;
    labelFile.value = '';
    loadFrame(localSamples.v1.data);
    const request = photoRevision;
    const image = new Image();
    image.src = localSamples.v1.image;
    try {
      await image.decode();
      if (request !== photoRevision) return;
      photo = image;
      status.textContent = 'Đã mở ảnh và JSON thật từ workspace.';
      render();
    } catch {
      if (request === photoRevision) status.textContent = 'Đã mở JSON thật. Hãy chọn thêm JPG cùng tên để xem overlay.';
    }
  });
  compare();
}
