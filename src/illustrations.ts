// The painted sheet has hand-spaced gutters. Use individual bounds to keep
// silhouettes intact at every icon size. Coordinates refer to the original PNG.
type Crop = [number, number, number, number]
const icons: Record<string, Crop> = {
  wood: [10, 29, 302, 282],
  wheat: [316, 10, 300, 301],
  flour: [636, 13, 293, 303],
  bread: [951, 44, 296, 265],
  build: [0, 328, 318, 290],
  bag: [324, 328, 293, 290],
  people: [620, 326, 325, 290],
  book: [946, 327, 308, 289],
  scroll: [12, 637, 298, 304],
  island: [313, 621, 314, 321],
  camera: [625, 659, 313, 272],
  settings: [948, 627, 293, 301],
  music: [0, 952, 295, 299],
  mail: [319, 945, 299, 301],
  jade: [619, 944, 319, 310],
  compass: [938, 943, 316, 311],
}
function sprite(sheet: string, [x, y, w, h]: Crop, width: number, height: number) {
  const pct = (n: number) => (100 * n).toFixed(4) + '%'
  const style =
    'background-size:' +
    pct(width / w) +
    ' ' +
    pct(height / h) +
    ';background-position:' +
    pct(x / (width - w)) +
    ' ' +
    pct(y / (height - h))
  return `<span class="${sheet}" aria-hidden="true" style="${style}"></span>`
}
export function art(name: string) {
  return icons[name] ? sprite('art', icons[name], 1254, 1254) : ''
}
