import "./edgeBlur.css";

const sampleBackdrop = "color-bands-1470x956.png";
const samples = [
  ["Sample backdrop", sampleBackdrop],
  ["Native glass and dividers", "native-glass-color-bands-1470x956.png"],
];
const blurExamples = [
  ["Original", "original"],
  ["Normal blur", "normal"],
  ["No-zoom blur", "no-zoom"],
] as const;
const mirrorOffsets = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0],          [1, 0],
  [-1, 1],  [0, 1],  [1, 1],
];

export function DockGlassReference() {
  const backdropUrl = `${import.meta.env.BASE_URL}sample-frames/${sampleBackdrop}`;

  return (
    <section aria-labelledby="dock-glass-reference-title">
      <h2 id="dock-glass-reference-title">Glass reference</h2>
      <section aria-labelledby="dock-blur-comparison-title">
        <h3 id="dock-blur-comparison-title">Blur comparison</h3>
        <div className="dock-blur-comparison">
          {blurExamples.map(([label, mode]) => (
            <figure key={mode}>
              <div className="edge-blur dock-blur-comparison__frame">
                <div className={mode === "no-zoom" ? "edge-blur__pixels" : undefined}>
                  <img
                    className={`dock-blur-comparison__image dock-blur-comparison__image--${mode}`}
                    src={backdropUrl}
                    alt="Color bands"
                    width={1470}
                    height={956}
                  />
                  {mode === "no-zoom" && mirrorOffsets.map(([x, y]) => (
                    <img
                      key={`${x},${y}`}
                      className="dock-blur-comparison__image edge-blur__mirror"
                      src={backdropUrl}
                      alt=""
                      aria-hidden="true"
                      style={{ transform: `translate(${x * 100}%, ${y * 100}%) scale(${x ? -1 : 1}, ${y ? -1 : 1})` }}
                    />
                  ))}
                </div>
              </div>
              <figcaption>{label}</figcaption>
            </figure>
          ))}
        </div>
      </section>
      {samples.map(([label, filename]) => {
        const url = `${import.meta.env.BASE_URL}sample-frames/${filename}`;
        return (
          <figure key={filename}>
            <figcaption><a href={url}>{label} · Full PNG</a></figcaption>
            <img
              className="dock-glass-reference-frame"
              src={url}
              alt={`${label}, cropped to the bottom of the display`}
              width={1470}
              height={96}
            />
          </figure>
        );
      })}
    </section>
  );
}
