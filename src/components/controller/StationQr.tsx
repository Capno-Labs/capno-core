import qrcode from 'qrcode-generator';

/**
 * A QR code for a learner station's link, drawn here as one SVG path:
 * nothing is fetched and nothing leaves the page. Dark modules on a white
 * ground with a quiet margin, whatever the theme, so a camera reads it.
 */
export function StationQr({ text, size }: { text: string; size: number }) {
  // Type 0 picks the smallest code that holds the text; M survives a
  // smudged or reflective screen.
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  const margin = 4;
  let path = '';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (code.isDark(row, col)) path += `M${col + margin} ${row + margin}h1v1h-1z`;
    }
  }
  const side = count + margin * 2;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${side} ${side}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR code for the learner station link"
      data-testid="station-qr"
    >
      <rect width={side} height={side} fill="white" />
      <path d={path} fill="black" />
    </svg>
  );
}
