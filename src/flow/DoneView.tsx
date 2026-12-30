import { useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { UploadResult } from '../core/index.ts';
import type { FlowStrings as Strings } from './strings-type.ts';
import { PrimaryButton, SecondaryButton } from './controls.tsx';
import { colors, sizes, softText, spacing, title, tokens } from './style.ts';
import { shareLink } from './MyReports.tsx';
import { useEffectOnce } from './use-effect-once.ts';

type Copy = 'copying' | 'copied' | 'refused' | 'unavailable';

/**
 * The report is with Nabrila, or still on its way (`result` is `null`: a spinner where the check
 * goes, D57): a check that draws itself, the light of the firefly turning on
 * beside it, and one action. The link is copied as the screen opens, so there is nothing to tap
 * to get it; Share hands it to another app. The link itself is never shown (CL-26).
 */
export function DoneView(props: {
  s: Strings;
  link: string;
  /** What the server answered; `null` while the report is still being sent. */
  result: UploadResult | null;
  /** `link` replaces the one shown while the report was being sent. */
  changed?: boolean;
  copySecret: ((text: string) => Promise<boolean>) | undefined;
  /** The link was copied or shared: closing no longer loses it. */
  onTaken?: () => void;
  onClose: () => void;
}) {
  const { s, link, result, copySecret } = props;
  const [copy, setCopy] = useState<Copy>(copySecret ? 'copying' : 'unavailable');
  const [fade] = useState(() => new Animated.Value(0));

  const copyLink = async () => {
    if (!copySecret) return;
    let copied = false;
    try {
      copied = await copySecret(link);
    } catch {
      // Offered again below; the link can still be shared.
    }
    setCopy(copied ? 'copied' : 'refused');
    if (copied) {
      props.onTaken?.();
      Animated.timing(fade, {
        toValue: 1,
        duration: tokens.durations.stepDot,
        useNativeDriver: true,
      }).start();
    }
  };
  useEffectOnce(() => {
    void copyLink();
  });

  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <View style={styles.column}>
        <View style={styles.spacer} />
        {result ? (
          <DoneMark />
        ) : (
          <View style={[styles.mark, styles.waiting]}>
            <ActivityIndicator color={colors.accent} size="large" />
          </View>
        )}
        <Text
          style={[title, styles.title]}
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
        >
          {!result ? s.sending : result.held ? s.linkHeld : s.linkReady}
        </Text>
        {copy === 'refused' ? (
          <SecondaryButton label={s.copy} onPress={() => void copyLink()} />
        ) : copy === 'unavailable' ? null : (
          <Animated.Text
            style={[styles.lead, { opacity: fade }]}
            accessibilityElementsHidden={copy !== 'copied'}
            importantForAccessibility={copy === 'copied' ? 'auto' : 'no-hide-descendants'}
          >
            {s.linkCopiedAuto}
          </Animated.Text>
        )}
        {!result || props.changed ? (
          <Text style={styles.lead}>{result ? s.linkChanged : s.linkSending}</Text>
        ) : null}
        <Text style={[softText, styles.small]}>{s.linkWarning}</Text>
        {result?.keyCustodyFailed && !result.held ? (
          <Text style={[softText, styles.small, styles.custody]}>{s.keyCustodyFailed}</Text>
        ) : null}
        <View style={styles.spacer} />
        <View style={styles.actions}>
          <PrimaryButton
            label={s.share}
            onPress={() => void shareLink(link).then((shared) => shared && props.onTaken?.())}
          />
          <SecondaryButton label={s.close} onPress={props.onClose} />
        </View>
      </View>
    </ScrollView>
  );
}

const MARK = sizes.doneMark;
const LIGHT = sizes.doneLight;
const GLOW = LIGHT + spacing.doneLightGlow * 2;
/** Where on the timeline the check closes. */
const CHECK_END = 0.62;
// The light sits on the disc's edge, up and to the right.
const LIGHT_AT = MARK / 2 + Math.cos(-Math.PI / 4) * (MARK / 2) * 0.86;
const LIGHT_TOP = MARK / 2 + Math.sin(-Math.PI / 4) * (MARK / 2) * 0.86;

/**
 * The check in its disc and the light on the disc's edge. The disc settles in, the check draws
 * in, then the light blinks on twice and stays lit, as a firefly does. Still when the phone asks
 * for less motion.
 */
function DoneMark() {
  const [t] = useState(() => new Animated.Value(0));
  useEffectOnce(() => {
    let run: Animated.CompositeAnimation | null = null;
    const play = (still: boolean) => {
      if (still) {
        t.setValue(1);
        return;
      }
      run = Animated.timing(t, {
        toValue: 1,
        duration: tokens.durations.doneMark,
        easing: Easing.linear,
        // RN before 0.87 cannot run eased interpolations on the native driver.
        useNativeDriver: false,
      });
      run.start();
    };
    AccessibilityInfo.isReduceMotionEnabled()
      .then(play)
      .catch(() => play(false));
    return () => run?.stop();
  });

  const expo = Easing.out(Easing.exp);
  const disc = {
    opacity: t.interpolate({ inputRange: [0, 0.3], outputRange: [0, 1], extrapolate: 'clamp' }),
    transform: [
      {
        scale: t.interpolate({
          inputRange: [0, 0.5],
          outputRange: [0.72, 1],
          easing: expo,
          extrapolate: 'clamp',
        }),
      },
    ],
  };
  const check = {
    opacity: t.interpolate({ inputRange: [0.22, 0.34], outputRange: [0, 1], extrapolate: 'clamp' }),
    transform: [
      {
        scale: t.interpolate({
          inputRange: [0.22, CHECK_END],
          outputRange: [0.4, 1],
          easing: Easing.out(Easing.back(2)),
          extrapolate: 'clamp',
        }),
      },
      { rotate: '45deg' },
    ],
  };
  const light = t.interpolate({
    inputRange: [CHECK_END - 0.04, 0.72, 0.8, 1],
    outputRange: [0, 1, 0.3, 1],
    extrapolate: 'clamp',
  });
  const glow = { opacity: light, transform: [{ scale: light }] };

  return (
    <View
      style={styles.mark}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[styles.disc, disc]} />
      <Animated.View style={[styles.check, check]} />
      <Animated.View style={[styles.glow, glow]} />
      <Animated.View style={[styles.light, { opacity: light }]} />
    </View>
  );
}

const STROKE = sizes.doneMarkStroke;

const styles = StyleSheet.create({
  scroll: { flexGrow: 1 },
  column: {
    flexGrow: 1,
    width: '100%',
    maxWidth: sizes.doneMaxWidth,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 16,
  },
  spacer: { flexGrow: 1, minHeight: 24 },
  title: { textAlign: 'center', fontSize: 24, marginTop: 32 },
  lead: { ...softText, fontSize: 16, lineHeight: 22, textAlign: 'center', marginTop: 10 },
  small: { fontSize: 13, lineHeight: 18, textAlign: 'center', color: colors.muted, marginTop: 6 },
  custody: { color: colors.textSoft, marginTop: 10 },
  actions: { gap: 4, marginTop: 32 },
  mark: { alignSelf: 'center', width: MARK, height: MARK },
  waiting: { justifyContent: 'center' },
  disc: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: MARK,
    height: MARK,
    borderRadius: MARK / 2,
    backgroundColor: colors.accentTint,
  },
  // An L of two borders turned 45°: the short arm and the long arm of the check.
  check: {
    position: 'absolute',
    left: MARK * 0.4,
    top: MARK * 0.22,
    width: MARK * 0.2,
    height: MARK * 0.4,
    borderRightWidth: STROKE,
    borderBottomWidth: STROKE,
    borderColor: colors.accent,
    borderBottomRightRadius: STROKE / 2,
  },
  glow: {
    position: 'absolute',
    left: LIGHT_AT - GLOW / 2,
    top: LIGHT_TOP - GLOW / 2,
    width: GLOW,
    height: GLOW,
    borderRadius: GLOW / 2,
    backgroundColor: colors.lightGlow,
  },
  // A ring of the night around the light parts it from the disc.
  light: {
    position: 'absolute',
    left: LIGHT_AT - LIGHT / 2 - 3,
    top: LIGHT_TOP - LIGHT / 2 - 3,
    width: LIGHT + 6,
    height: LIGHT + 6,
    borderRadius: LIGHT / 2 + 3,
    borderWidth: 3,
    borderColor: colors.night900,
    backgroundColor: colors.light,
  },
});
