import { describe, expect, it } from "vite-plus/test";

import { createSwipe, flightKeyframe } from "./imageFlight";

describe("flightKeyframe", () => {
  it("scales the image to cover the thumbnail and crops around its center", () => {
    const keyframe = flightKeyframe(
      { x: 0, y: 0, width: 800, height: 400 },
      { x: 0, y: 0, width: 112, height: 64 },
      12,
    );

    expect(keyframe.transform).toBe("translate(-344px, -168px) scale(0.16)");
    expect(keyframe.clipPath).toBe("inset(0px 50px 0px 50px round 75px)");
  });

  it("crops from the top when the thumbnail shows its top edge", () => {
    const keyframe = flightKeyframe(
      { x: 0, y: 0, width: 800, height: 400 },
      { x: 0, y: 0, width: 112, height: 64 },
      12,
      { x: 0, y: 0 },
    );

    expect(keyframe.transform).toBe("translate(-336px, -168px) scale(0.16)");
    expect(keyframe.clipPath).toBe("inset(0px 100px 0px 0px round 75px)");
  });
});

describe("createSwipe", () => {
  it("reports one horizontal swipe once the threshold is crossed", () => {
    const directions: Array<-1 | 1> = [];
    const swipe = createSwipe((direction) => directions.push(direction));

    swipe({ deltaX: 20, deltaY: 0, ctrlKey: false, timeStamp: 0 });
    swipe({ deltaX: 50, deltaY: 0, ctrlKey: false, timeStamp: 10 });
    swipe({ deltaX: 80, deltaY: 0, ctrlKey: false, timeStamp: 20 });

    expect(directions).toEqual([1]);
  });

  it("ignores vertical and pinch gestures and allows another swipe after a pause", () => {
    const directions: Array<-1 | 1> = [];
    const swipe = createSwipe((direction) => directions.push(direction));

    swipe({ deltaX: 100, deltaY: 0, ctrlKey: true, timeStamp: 0 });
    swipe({ deltaX: 0, deltaY: 100, ctrlKey: false, timeStamp: 1 });
    expect(directions).toEqual([]);

    swipe({ deltaX: -60, deltaY: 0, ctrlKey: false, timeStamp: 2 });
    expect(directions).toEqual([-1]);

    swipe({ deltaX: -70, deltaY: 0, ctrlKey: false, timeStamp: 500 });
    expect(directions).toEqual([-1, -1]);
  });
});
