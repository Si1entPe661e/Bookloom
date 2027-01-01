import { Slider } from "@base-ui/react/slider";
import { useState } from "react";
import type { Place, Reader } from "../../reading/reader";

const percent = (fraction: number) => `${(fraction * 100).toFixed(1)}%`;

export default function Progress({
  reader,
  place,
  paged,
}: {
  reader: Reader;
  place: Place;
  paged: boolean;
}) {
  const [dragged, setDragged] = useState<number | null>(null);
  const value = dragged ?? place.fraction;
  return (
    <footer className="progress">
      <span className="progress-text">
        {paged && `${place.page} / ${place.total}　`}
        {percent(place.fraction)}
      </span>
      <div className="progress-bar">
        <Slider.Root
          className="slider"
          min={0}
          max={1}
          step={0.0005}
          value={value}
          onValueChange={(next) => setDragged(next as number)}
          onValueCommitted={(next) => {
            reader.goToFraction(next as number);
            setTimeout(() => setDragged(null), 400);
          }}
        >
          <Slider.Control className="slider progress-control">
            <Slider.Track className="slider-track">
              <Slider.Indicator className="slider-fill" />
              <Slider.Thumb className="slider-thumb" aria-label="阅读进度" />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
        <span>{percent(value)}</span>
      </div>
    </footer>
  );
}
