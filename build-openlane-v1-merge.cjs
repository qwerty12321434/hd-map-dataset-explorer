const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, 'OpenLane-V1');
const releases = path.join(root, '_packages', 'lane3d_1000_validation_test');
const output = path.join(root, '_merged');
const cellSize = 0.2;
const heightStep = 0.05;

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function matrix4(value) {
  return Array.isArray(value) && value.length === 4 && value.every(row =>
    Array.isArray(row) && row.length === 4 && row.every(Number.isFinite));
}

function transform(matrix, x, y, z) {
  return matrix.slice(0, 3).map(row => row[0]*x + row[1]*y + row[2]*z + row[3]);
}

function inversePosePoint(pose, x, y, z) {
  const dx = x - pose[0][3], dy = y - pose[1][3], dz = z - pose[2][3];
  return [0,1,2].map(i => pose[0][i]*dx + pose[1][i]*dy + pose[2][i]*dz);
}

function listFrames(split, category) {
  const base = path.join(releases, split, category ?? '');
  const folders = fs.readdirSync(base, {withFileTypes: true})
    .filter(entry => entry.isDirectory() && entry.name.startsWith('segment-'));
  return folders.flatMap(folder => {
    const dir = path.join(base, folder.name);
    return fs.readdirSync(dir).filter(name => name.endsWith('.json')).map(name => ({
      segment: folder.name, name, file: path.join(dir, name), category
    }));
  });
}

function buildSegment(records) {
  const tracks = new Map();
  const examples = [];
  const route = [];
  let reference = null, referenceFrame, pointCount = 0, frameCount = 0, skipped = 0;
  const round = value => Math.round(value * 100) / 100;

  for (const record of records) {
    const frame = readJson(record.file);
    if (!matrix4(frame.pose) || !matrix4(frame.extrinsic) || !Array.isArray(frame.lane_lines)) {
      skipped++;
      continue;
    }
    if (!reference) {
      reference = frame.pose;
      referenceFrame = record.name.slice(0,-5);
    }
    const position = inversePosePoint(reference, frame.pose[0][3], frame.pose[1][3], frame.pose[2][3]);
    route.push(...position.map(round));
    const example = examples.length < 3 ? { id: record.name.slice(0,-5), filePath: frame.file_path, xyz: [], position: position.map(round) } : null;
    if (example) examples.push(example);
    frameCount++;
    for (const [lineIndex, line] of frame.lane_lines.entries()) {
      const [xs, ys, zs] = line.xyz ?? [];
      if (![xs,ys,zs].every(Array.isArray) || xs.length !== ys.length || ys.length !== zs.length || !xs.length) continue;
      const trackId = Number.isInteger(line.track_id) && line.track_id >= 0 ? line.track_id : null;
      const key = trackId === null ? `untracked-${line.category}` : `track-${trackId}`;
      if (!tracks.has(key)) tracks.set(key, { trackId, categories: new Set(), grid: new Map() });
      const track = tracks.get(key);
      track.categories.add(line.category);
      for (let i = 0; i < xs.length; i++) {
        if (![xs[i],ys[i],zs[i]].every(Number.isFinite)) continue;
        const camera = [xs[i],ys[i],zs[i]];
        const vehicle = transform(frame.extrinsic, ...camera);
        const global = transform(frame.pose, ...vehicle);
        const local = inversePosePoint(reference, ...global);
        const x = Math.round(local[0]/cellSize), y = Math.round(local[1]/cellSize);
        const z = Math.round(local[2]/heightStep);
        const cell = `${x},${y},${z}`;
        track.grid.set(cell, (track.grid.get(cell) ?? 0) + 1);
        pointCount++;
        if (example) {
          example.xyz.push(...local.map(round));
          if (!example.check) example.check = { line: lineIndex, point: i, camera, vehicle, global, local };
        }
      }
    }
  }
  const layers = [...tracks.values()].map(track => {
    const cells = [];
    for (const [cell,count] of track.grid) cells.push(...cell.split(',').map(Number),count);
    return { trackId: track.trackId, categories: [...track.categories], cells };
  });
  return { referenceFrame, frameCount, skipped, pointCount,
    cellCount: layers.reduce((sum,layer) => sum + layer.cells.length/4,0), route, examples, layers };
}

function writeScript(file, code) {
  const temp = file + '.tmp';
  fs.writeFileSync(temp, code);
  fs.renameSync(temp, file);
}

function main() {
  const records = new Map();
  const categoriesBySegment = new Map();
  let duplicates = 0;
  for (const row of listFrames('validation')) records.set(`${row.segment}/${row.name}`, row);
  for (const dir of fs.readdirSync(path.join(releases, 'test'), {withFileTypes: true}).filter(entry => entry.isDirectory())) {
    for (const row of listFrames('test', dir.name)) {
      if (!categoriesBySegment.has(row.segment)) categoriesBySegment.set(row.segment, new Set());
      categoriesBySegment.get(row.segment).add(dir.name);
      const key = `${row.segment}/${row.name}`;
      if (records.has(key)) duplicates++;
      else records.set(key,row);
    }
  }
  const segments = new Map();
  for (const row of records.values()) {
    if (!segments.has(row.segment)) segments.set(row.segment, []);
    segments.get(row.segment).push(row);
  }
  fs.mkdirSync(output, {recursive: true});
  const index = [];
  for (const [segment,rows] of segments) {
    rows.sort((a,b) => a.name.localeCompare(b.name));
    const data = buildSegment(rows);
    const categories = [...(categoriesBySegment.get(segment) ?? [])];
    index.push({ segment, categories, frameCount: data.frameCount, skipped: data.skipped, pointCount: data.pointCount, cellCount: data.cellCount });
    writeScript(path.join(output, segment + '.js'), `window.loadOpenLaneV1Merged(${JSON.stringify(segment)},${JSON.stringify(data)});\n`);
    if (index.length % 25 === 0) console.log(`Processed ${index.length}/${segments.size} segments`);
  }
  writeScript(path.join(output, 'index.js'), `const openLaneV1MergeIndex = ${JSON.stringify({cellSize, heightStep, duplicates, segments: index})};\n`);
  console.log(JSON.stringify({segments: index.length, frames: records.size, duplicates,
    valid: index.reduce((sum,row) => sum + row.frameCount,0),
    points: index.reduce((sum,row) => sum + row.pointCount,0),
    cells: index.reduce((sum,row) => sum + row.cellCount,0)}));
}

if (require.main === module) main();
module.exports = { transform, inversePosePoint, buildSegment };
