import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { FlowStrings as Strings } from './strings-type.ts';
import { glance, lines, type ReportSummary } from './summary.ts';
import { colors, radii, softText, title } from './style.ts';

/** What gets sent, in short lines with a glyph each. A tap opens the full list. */
export function SentCard({ s, summary }: { s: Strings; summary: ReportSummary }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${s.included}. ${s.seeDetails}`}
        onPress={() => setOpen(true)}
        style={styles.card}
      >
        <View style={styles.header}>
          <Text style={styles.heading}>{s.included}</Text>
          <Text style={styles.link}>{`${s.seeDetails} ›`}</Text>
        </View>
        {glance(s, summary).map((line) => (
          <Line key={line.text} glyph={line.glyph} text={line.text} />
        ))}
        <View style={styles.divider} />
        <Line glyph="🔒" text={s.sendsEncrypted} />
      </Pressable>
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={s.close}
          style={styles.backdrop}
          onPress={() => setOpen(false)}
        />
        <View style={styles.sheet}>
          <ScrollView contentContainerStyle={styles.sheetBody}>
            <Text style={title}>{s.included}</Text>
            {lines(s, summary).map((line) => (
              <Text key={line} style={[softText, styles.bullet]}>{`•  ${line}`}</Text>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

function Line({ glyph, text }: { glyph: string; text: string }) {
  return (
    <View style={styles.line}>
      <Text style={styles.glyph}>{glyph}</Text>
      <Text style={[softText, styles.lineText]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.night600,
    backgroundColor: colors.night800,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  heading: { color: colors.text, fontSize: 14, fontWeight: '600' },
  link: { color: colors.accent, fontSize: 14 },
  line: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 4, gap: 10 },
  glyph: { color: colors.accent, fontSize: 15, width: 20, textAlign: 'center' },
  lineText: { flex: 1 },
  divider: { height: 1, backgroundColor: colors.night600, marginVertical: 8 },
  backdrop: { flex: 1, backgroundColor: colors.glassShadow },
  sheet: {
    maxHeight: '75%',
    backgroundColor: colors.night700,
    borderTopLeftRadius: radii.glass,
    borderTopRightRadius: radii.glass,
  },
  sheetBody: { padding: 20, paddingBottom: 32, gap: 8 },
  bullet: { lineHeight: 20 },
});
