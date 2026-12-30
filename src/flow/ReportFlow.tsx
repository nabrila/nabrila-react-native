import { useCallback, useRef, useState } from 'react';
import { useLatest } from './use-latest.ts';
import {
  BackHandler,
  Dimensions,
  Platform,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';
import type { Screenshot, UploadFailure, UploadResult } from '../core/index.ts';
import type { ReportKind } from '../engine/report-schema.ts';
import { flowStrings } from '../flow-strings.ts';
import { replaySpan } from '../native-ports.ts';
import { MAX_IMAGE_SIDE } from '../report.ts';
import type { OpenResult } from '../types.ts';
import type { Annotation, AnnotationTool, Point } from './annotations.ts';
import { BurnView } from './BurnView.tsx';
import { DescribeStep } from './DescribeStep.tsx';
import { CloseDialog, DiscardDialog } from './DiscardDialog.tsx';
import { flowHost, type FlowSession } from './host.ts';
import { locate, type PointedElement } from './locate.ts';
import { MarkStep } from './MarkStep.tsx';
import { linkOf } from './MyReports.tsx';
import { DoneView } from './DoneView.tsx';
import { FailedView, SendingView } from './ResultViews.tsx';
import type { ShipmentOutcome } from './shipment.ts';
import { colors } from './style.ts';
import { replaySeconds } from './summary.ts';
import { useEffectOnce } from './use-effect-once.ts';

/** Marks these screens: the native side records nothing until they are gone. */
const REPORT_ID = 'nabrila-report';

type Phase = 'editing' | 'sending' | 'done' | 'failed';
type Failed = { failure: UploadFailure; saved: boolean; drawingLost: boolean };

/**
 * The report flow, full screen: mark the screenshot, then say what happened and see what is sent;
 * then send and get the link. Closing at any step before sending sends nothing.
 */
export function ReportFlow({ session }: { session: FlowSession }) {
  const { runtime, shipment } = session;
  const s = flowStrings();
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [tool, setTool] = useState<AnnotationTool>('pen');
  const [kind, setKind] = useState<ReportKind | null>(null);
  const [note, setNote] = useState('');
  const [pointed, setPointed] = useState<PointedElement | null>(null);
  const [phase, setPhase] = useState<Phase>('editing');
  const [step, setStep] = useState<0 | 1>(0);
  const [asking, setAsking] = useState(false);
  const [burning, setBurning] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  /** The link is on screen while the report is still being sent (D57). */
  const [early, setEarly] = useState(false);
  /** What `open()` resolves to: how the send ends, when the flow closes before it does. */
  const outcome = useRef<OpenResult | Promise<OpenResult>>({ kind: 'cancelled' });
  const burnReady = useRef<(() => void) | null>(null);
  const burnFail = useRef<(() => void) | null>(null);
  const onBurnReady = useCallback(() => burnReady.current?.(), []);
  const onBurnFail = useCallback(() => burnFail.current?.(), []);

  const [summary, setSummary] = useState(session.summary);
  // Until the video is made, the summary tells what was frozen. The video may cover less, or not be.
  useEffectOnce(() => {
    void session.replay?.taken.then((taken) => {
      const seconds = replaySeconds(taken && replaySpan(taken.meta));
      setSummary((now) =>
        now.replaySeconds === seconds ? now : { ...now, replaySeconds: seconds }
      );
    });
  });

  const dirty = annotations.length > 0 || pointed !== null || kind !== null || note.trim() !== '';

  const closed = useRef(false);
  const sending = useRef(false);
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    session.finish(outcome.current);
  }, [session]);

  // The app took the scope away while the flow was open: it ends as if closed, so `open()`
  // resolves and recording starts again. Checked a moment later, as Strict Mode mounts twice.
  const alive = useRef(false);
  const closeRef = useLatest(close);
  useEffectOnce(() => {
    flowHost.shown();
    alive.current = true;
    return () => {
      alive.current = false;
      if (closed.current) return;
      setTimeout(() => {
        if (alive.current) return;
        if (sending.current) {
          // The drawing may have unmounted before it could signal readiness.
          burnFail.current?.();
        } else closeRef.current();
      }, 0);
    };
  });

  /** Not null while asking about a link nobody took: whether the phone kept it. */
  const [leaving, setLeaving] = useState<{ kept: boolean } | null>(null);
  const closeDone = async () => {
    if (shipment.linkTaken) return close();
    const sent = await runtime.sent.list().catch(() => []);
    if (shipment.linkTaken) return close();
    setLeaving({ kept: sent.some((report) => linkOf(report) === result?.link) });
  };

  const requestClose = () => (dirty ? setAsking(true) : close());

  const back = () => {
    if (asking) return setAsking(false);
    if (leaving) return setLeaving(null);
    if (phase === 'sending') return early ? close() : undefined;
    if (phase === 'done') return void closeDone();
    if (phase !== 'editing') return close();
    if (step === 1) return setStep(0);
    requestClose();
  };
  const backRef = useLatest(back);
  // The system back button never moves the app behind the flow.
  useEffectOnce(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      backRef.current();
      return true;
    });
    return () => subscription.remove();
  });

  const aspect =
    session.png && session.png.width > 0 && session.png.height > 0
      ? session.png.width / session.png.height
      : windowAspect();

  /** Takes the screen again with the drawings on it, from the view that shows only them. */
  const burn = (): Promise<Screenshot> =>
    new Promise<Screenshot>((resolve, reject) => {
      burnReady.current = () => {
        burnFail.current = null;
        runtime.deps.ports.capture
          .captureScreen({ maxSide: MAX_IMAGE_SIDE })
          .then(resolve, reject)
          .finally(() => setBurning(false));
      };
      burnFail.current = () => {
        setBurning(false);
        reject(new Error('the screenshot did not load'));
      };
      setBurning(true);
    });

  const send = async () => {
    if (sending.current || phase === 'sending') return;
    sending.current = true;
    setEarly(false);
    setPhase('sending');
    try {
      const running: Promise<ShipmentOutcome> = shipment.send(
        { note, kind, element: pointed ? { ...pointed } : null },
        annotations.length > 0 && session.imageUri ? burn : null,
        () => {
          outcome.current = running.then((end) =>
            end.kind === 'drawingLost' ? { kind: 'cancelled' } : end
          );
          setEarly(true);
        }
      );
      const sent = await running;
      if (sent.kind === 'sent') {
        outcome.current = sent;
        setResult(sent.result);
        setPhase('done');
      } else if (sent.kind === 'failed') {
        outcome.current = sent;
        setFailed({ failure: sent.failure, saved: sent.saved, drawingLost: false });
        setPhase('failed');
      } else {
        setFailed({ failure: 'server', saved: false, drawingLost: true });
        setPhase('failed');
      }
    } finally {
      sending.current = false;
      if (!alive.current) closeRef.current();
    }
  };

  const editAgain = () => {
    shipment.reset();
    setFailed(null);
    setPhase('editing');
  };

  /** The link on screen: the early one stays while it is the right one. */
  const done = phase === 'done' ? result : null;
  const changed = shipment.isChanged(done?.id);
  const link =
    done !== null || (phase === 'sending' && early)
      ? changed
        ? done?.link
        : (shipment.early?.link ?? done?.link)
      : undefined;

  const point = (spot: Point) => setPointed(locate(spot, session.snapshot.events));

  if (burning && session.imageUri) {
    return (
      // No background here: the picture is all that is on screen when the screen is taken.
      <View collapsable={false} nativeID={REPORT_ID} style={styles.burn}>
        <BurnView
          imageUri={session.imageUri}
          annotations={annotations}
          onReady={onBurnReady}
          onFail={onBurnFail}
        />
      </View>
    );
  }
  return (
    <View collapsable={false} nativeID={REPORT_ID} style={styles.root}>
      <SafeAreaView style={[styles.fill, styles.safe]}>
        {phase === 'editing' && step === 0 ? (
          <MarkStep
            s={s}
            imageUri={session.imageUri}
            aspect={aspect}
            annotations={annotations}
            tool={tool}
            pointed={pointed}
            onTool={setTool}
            onChange={setAnnotations}
            onPoint={point}
            onClearPoint={() => setPointed(null)}
            onClose={requestClose}
            onNext={() => setStep(1)}
          />
        ) : null}
        {phase === 'editing' && step === 1 ? (
          <DescribeStep
            s={s}
            imageUri={session.imageUri}
            aspect={aspect}
            annotations={annotations}
            summary={summary}
            sent={() => runtime.sent.list()}
            copySecret={runtime.deps.flow?.copySecret}
            note={note}
            kind={kind}
            pointed={pointed}
            onNote={setNote}
            onKind={setKind}
            onClearPoint={() => setPointed(null)}
            onBack={() => setStep(0)}
            onSend={() => void send()}
          />
        ) : null}
        {phase === 'sending' && !early ? <SendingView s={s} /> : null}
        {link !== undefined ? (
          // One screen, which changes when the report arrives; another link starts it over.
          <DoneView
            key={link}
            s={s}
            link={link}
            result={done}
            changed={changed}
            copySecret={runtime.deps.flow?.copySecret}
            onTaken={shipment.took}
            onClose={done ? () => void closeDone() : close}
          />
        ) : null}
        {phase === 'failed' && failed ? (
          <FailedView
            s={s}
            {...failed}
            hasLink={shipment.early !== null && shipment.linkTaken}
            onRetry={() => void send()}
            onEditAgain={editAgain}
            onClose={close}
          />
        ) : null}
      </SafeAreaView>
      <DiscardDialog
        s={s}
        visible={asking}
        onKeep={() => setAsking(false)}
        onDiscard={() => {
          setAsking(false);
          close();
        }}
      />
      <CloseDialog
        s={s}
        visible={leaving !== null}
        kept={leaving?.kept ?? false}
        onKeep={() => setLeaving(null)}
        onDiscard={close}
      />
    </View>
  );
}

function windowAspect(): number {
  const { width, height } = Dimensions.get('window');
  return height > 0 ? width / height : 1;
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.night900,
  },
  burn: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  fill: { flex: 1 },
  safe: { paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight ?? 0) : 0 },
});
