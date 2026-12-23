import { useEffect, useState } from "react";

export function useNarrow(width: number) {
  const [narrow, setNarrow] = useState(window.innerWidth < width);
  useEffect(() => {
    const update = () => setNarrow(window.innerWidth < width);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [width]);
  return narrow;
}
