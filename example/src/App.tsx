import { useState } from 'react';
import { Button, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import { Nabrila, NabrilaMask, NabrilaScope } from '@nabrila/react-native';

/** Where reports go. Point it at a local server (`http://10.0.2.2:5173` on the Android emulator) to test. */
const ENDPOINT = 'https://nabrila.com';
const APP_KEY = 'nbr_example';

Nabrila.start({
  appKey: APP_KEY,
  enabled: true,
  endpoint: ENDPOINT,
  network: { captureBodies: true },
  replay: { enabled: true },
});

type Screen = 'home' | 'details';

function Home({ onNavigate }: { onNavigate: () => void }) {
  const [status, setStatus] = useState('Ready');

  const report = async () => {
    setStatus('Reporting…');
    const result = await Nabrila.open();
    setStatus(
      result.kind === 'sent'
        ? result.result.link
        : result.kind === 'failed'
          ? `failed: ${result.failure}${result.saved ? ' (saved)' : ''}`
          : result.kind === 'cancelled'
            ? 'cancelled'
            : `unavailable: ${result.message}`
    );
  };

  return (
    <View style={styles.body}>
      <Text style={styles.title}>Nabrila</Text>
      <Button
        title="Log something"
        onPress={() => console.log('hello from the example', { at: Date.now() })}
      />
      <Button
        title="Throw an error"
        onPress={() => {
          setTimeout(() => {
            throw new Error('example error');
          }, 0);
        }}
      />
      <Button
        title="Fetch a public JSON"
        onPress={() => {
          fetch('https://jsonplaceholder.typicode.com/todos/1')
            .then((response) => response.json())
            .then((json) => console.log('fetched', json))
            .catch((error: Error) => console.warn('fetch failed', error.message));
        }}
      />
      <NabrilaMask>
        <Text>Card 4242 4242 4242 4242</Text>
      </NabrilaMask>
      <Button title="Go to details" onPress={onNavigate} />
      <Button title="Report a problem" onPress={() => void report()} />
      <Text testID="status">{status}</Text>
    </View>
  );
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('home');
  const go = (next: Screen) => {
    setScreen(next);
    // Two plain views, no navigation library: tell the SDK about the change by hand.
    Nabrila.navigationRef.current = { getCurrentRoute: () => ({ name: next }) };
    Nabrila.onNavigationChange();
  };

  return (
    <NabrilaScope>
      <SafeAreaView style={styles.container}>
        {screen === 'home' ? (
          <Home onNavigate={() => go('details')} />
        ) : (
          <View style={styles.body}>
            <Text style={styles.title}>Details</Text>
            <Button title="Back" onPress={() => go('home')} />
          </View>
        )}
      </SafeAreaView>
    </NabrilaScope>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  body: { flex: 1, justifyContent: 'center', gap: 8, padding: 24 },
  title: { fontSize: 24, fontWeight: '600', textAlign: 'center' },
});
