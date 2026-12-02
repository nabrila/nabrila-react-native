import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import type { Annotation } from './annotations.ts';
import { StrokeLayer } from './StrokeLayer.tsx';

/** Frames to wait after the picture loaded, so it is on screen when the screen is taken. */
const PAINT_FRAMES = 3;
/** The picture never loaded: the drawings cannot be burned in. */
const GIVE_UP_MS = 3000;

/**
 * Only the screenshot, over the whole screen, and the drawings over it: no margins, no controls, no
 * background or scrim of its own, a picture that fills the same area as the screen that was
 * captured. The screen is taken while this shows, so the drawings become part of the picture that
 * is sealed and sent. `onReady` fires once the picture has loaded and a few frames were painted;
 * `onFail` when it never loads.
 */
export function BurnView(props: {
  imageUri: string;
  annotations: Annotation[];
  onReady: () => void;
  onFail: () => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [loaded, setLoaded] = useState(false);
  const { onReady, onFail } = props;
  const told = useRef(false);

  useEffect(() => {
    if (loaded && size.width > 0 && !told.current) {
      let frames = 0;
      let handle = 0;
      const tick = () => {
        if (++frames < PAINT_FRAMES) {
          handle = requestAnimationFrame(tick);
        } else {
          told.current = true;
          onReady();
        }
      };
      handle = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(handle);
    }
    return undefined;
  }, [loaded, size.width, onReady]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!told.current) {
        told.current = true;
        onFail();
      }
    }, GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [onFail]);

  return (
    <View
      testID="nabrila-burn"
      style={styles.fill}
      onLayout={(event) => setSize(event.nativeEvent.layout)}
    >
      <Image
        testID="nabrila-burn-image"
        source={{ uri: props.imageUri }}
        resizeMode="stretch"
        // Android fades a picture in: a capture taken mid-fade comes out darkened.
        fadeDuration={0}
        style={styles.fill}
        onLoad={() => setLoaded(true)}
      />
      <StrokeLayer annotations={props.annotations} size={size} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
});
