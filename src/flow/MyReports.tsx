import { useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { buildShareLink, type SentReport } from '../core/index.ts';
import { SecondaryButton } from './controls.tsx';
import type { FlowStrings as Strings } from './strings-type.ts';
import { colors, radii, softText, title } from './style.ts';
import { useEffectOnce } from './use-effect-once.ts';

/** Android reports success even after dismissal, so a handoff cannot be confirmed. */
export async function shareLink(link: string): Promise<boolean> {
  try {
    const result = await Share.share({ message: link });
    return Platform.OS !== 'android' && result.action === Share.sharedAction;
  } catch {
    return false;
  }
}

/** The link of a sent report, put together here: the key does not leave the phone. */
export const linkOf = (report: SentReport): string =>
  buildShareLink({ id: report.id, key: report.key, origin: report.endpoint });

type Props = {
  s: Strings;
  load: () => Promise<SentReport[]>;
  copySecret: ((text: string) => Promise<boolean>) | undefined;
};

/**
 * Opens the reports this phone sent, each with Copy and Share. Not there until it has sent one.
 * The links are never shown (CL-26).
 */
export function MyReports({ s, load, copySecret }: Props) {
  const [reports, setReports] = useState<SentReport[]>([]);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  useEffectOnce(() => {
    // The report being written matters more than the list of old ones.
    load().then(setReports, () => undefined);
  });

  const copy = async (report: SentReport) => {
    const done = await copySecret?.(linkOf(report)).catch(() => false);
    if (done) setCopied(report.id);
  };

  if (reports.length === 0) return null;
  const close = () => setOpen(false);
  return (
    <>
      <SecondaryButton label={`${s.myReports} (${reports.length})`} onPress={() => setOpen(true)} />
      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={s.close}
          style={styles.backdrop}
          onPress={close}
        />
        <View style={styles.sheet}>
          <ScrollView contentContainerStyle={styles.body}>
            <Text style={title} accessibilityRole="header">
              {s.myReports}
            </Text>
            <Text style={[softText, styles.hint]}>{s.myReportsHint}</Text>
            {reports.map((report) => (
              <View key={report.id} style={styles.row}>
                <Text style={[softText, styles.when]}>{whenSent(report.sentAt)}</Text>
                {copySecret ? (
                  <SecondaryButton
                    label={copied === report.id ? s.copied : s.copy}
                    onPress={() => void copy(report)}
                  />
                ) : null}
                <SecondaryButton label={s.share} onPress={() => void shareLink(linkOf(report))} />
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

/** `2026-12-24 15:43`, in the phone's time: read the same in every language. */
export function whenSent(at: number): string {
  const t = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  const day = `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}`;
  return `${day} ${two(t.getHours())}:${two(t.getMinutes())}`;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.glassShadow },
  sheet: {
    maxHeight: '75%',
    backgroundColor: colors.night700,
    borderTopLeftRadius: radii.glass,
    borderTopRightRadius: radii.glass,
  },
  body: { padding: 20, paddingBottom: 32 },
  hint: { marginTop: 4, marginBottom: 8 },
  // Wraps: at large text the buttons go under the date.
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  when: { flexGrow: 1 },
});
