import { useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { flowStrings } from '../flow-strings.ts';
import type { NabrilaRuntime } from '../runtime.ts';
import { shareLink } from './MyReports.tsx';
import { colors, tokens } from './style.ts';

/** `nativeID` of the banner, so the tap recorder leaves the SDK's own banner out. */
export const BANNER_ID = 'nabrila-delivered-banner';

/**
 * The link of a saved report that went out after its flow was closed, shown over the app until
 * the person copies, shares or closes it.
 */
export function DeliveredBanner({ runtime }: { runtime: NabrilaRuntime }) {
  const list = useSyncExternalStore(
    runtime.subscribeDelivered,
    () => runtime.undelivered,
    () => runtime.undelivered
  );
  const result = list[0];
  if (!result) return null;
  const s = flowStrings();
  const copySecret = runtime.deps.flow?.copySecret;
  const seen = (dismiss = false) => void runtime.delivery.seen(result, { dismiss });
  return (
    <View nativeID={BANNER_ID} style={styles.banner} accessibilityLiveRegion="polite">
      <Text style={styles.text}>
        {result.held ? s.linkHeld : result.linkChanged ? s.linkChanged : s.deliveredLater}
      </Text>
      {copySecret ? (
        <Action
          glyph="⧉"
          label={s.copy}
          onPress={async () => {
            if (await copySecret(result.link).catch(() => false)) seen();
          }}
        />
      ) : null}
      <Action
        glyph="⇪"
        label={s.share}
        onPress={async () => {
          if (await shareLink(result.link)) seen();
        }}
      />
      <Action glyph="✕" label={s.close} onPress={() => seen(true)} />
    </View>
  );
}

function Action(props: { glyph: string; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={styles.action}
    >
      <Text style={styles.glyph}>{props.glyph}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    top: 48,
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    borderRadius: 12,
    backgroundColor: colors.floatingSurface,
    elevation: 6,
  },
  text: { flex: 1, color: tokens.colors.floatingIcon, fontSize: 14, paddingVertical: 8 },
  action: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  glyph: { color: tokens.colors.floatingIcon, fontSize: 20 },
});
