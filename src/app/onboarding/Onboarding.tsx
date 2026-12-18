import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Alert,
  BackHandler,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { ArrowLeft, ArrowRight } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppTheme } from '../../shared/theme/useAppTheme';

const welcome = {
  title: 'Welcome to TaskFlow',
  description: 'Plan your tasks and see what you get done.',
  artwork: require('../../../assets/branding/taskflow-play-icon.png'),
};

const slides = [
  {
    title: 'Works offline',
    description:
      'Create and edit tasks without an internet connection. Your work is saved on this device.',
    artwork: require('../../../assets/onboarding/offline.png'),
  },
  {
    title: 'Plan with Calendar',
    description: 'See what’s due and plan ahead with week and month views.',
    artwork: require('../../../assets/onboarding/calendar.png'),
  },
  {
    title: 'Organize and track progress',
    description:
      'Prioritize what matters and see what you’ve completed in Stats.',
    artwork: require('../../../assets/onboarding/progress.png'),
  },
];

export default function Onboarding({
  onFinish,
}: {
  onFinish: () => Promise<void>;
}) {
  const { colors, dark } = useAppTheme();
  const { height } = useWindowDimensions();
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const titleRef = useRef<ComponentRef<typeof Text>>(null);
  const isWelcome = step === 0;
  const lastStep = step === slides.length;
  const page = isWelcome ? welcome : slides[step - 1];
  const buttonText = dark ? colors.background : colors.surface;
  const artworkBackground = dark ? colors.surface : '#EEF2FF';

  useEffect(() => {
    if (titleRef.current) {
      AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
    }
  }, [step]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (savingRef.current) {
          return true;
        }
        if (step === 0) {
          return false;
        }
        setStep(step - 1);
        return true;
      },
    );
    return () => subscription.remove();
  }, [step]);

  const finish = async () => {
    if (savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      await onFinish();
    } catch {
      savingRef.current = false;
      setSaving(false);
      Alert.alert(
        'Could not finish setup',
        'Try again to save your walkthrough choice.',
      );
    }
  };

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <View style={styles.frame}>
        <View style={styles.toolbar}>
          {!isWelcome && (
            <Pressable
              accessibilityRole="button"
              disabled={saving}
              onPress={() => setStep(step - 1)}
              style={styles.toolbarButton}
            >
              <ArrowLeft size={18} color={colors.secondaryText} />
              <Text
                style={[styles.toolbarText, { color: colors.secondaryText }]}
              >
                Back
              </Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={saving}
            onPress={finish}
            style={[styles.toolbarButton, styles.skipButton]}
          >
            <Text style={[styles.toolbarText, { color: colors.secondaryText }]}>
              Skip
            </Text>
          </Pressable>
        </View>

        <ScrollView key={step} contentContainerStyle={styles.content}>
          {isWelcome ? (
            <Image
              accessible={false}
              source={page.artwork}
              style={styles.logo}
            />
          ) : (
            <View
              style={[
                styles.artworkFrame,
                {
                  height: Math.min(280, Math.max(165, height * 0.33)),
                  backgroundColor: artworkBackground,
                  borderColor: colors.border,
                },
              ]}
            >
              <Image
                accessible={false}
                source={page.artwork}
                resizeMode="contain"
                style={styles.artwork}
              />
            </View>
          )}
          <Text
            accessibilityRole="header"
            ref={titleRef}
            style={[styles.title, { color: colors.text }]}
          >
            {page.title}
          </Text>
          <Text style={[styles.description, { color: colors.secondaryText }]}>
            {page.description}
          </Text>
        </ScrollView>

        <View style={styles.footer}>
          {!isWelcome && (
            <View
              accessible
              accessibilityLabel={`Step ${step} of ${slides.length}`}
              style={styles.progress}
            >
              {slides.map((slide, index) => (
                <View
                  key={slide.title}
                  style={[
                    styles.dot,
                    {
                      backgroundColor:
                        index + 1 === step ? colors.primary : colors.border,
                    },
                    index + 1 === step && styles.activeDot,
                  ]}
                />
              ))}
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy: saving, disabled: saving }}
            disabled={saving}
            onPress={lastStep ? finish : () => setStep(step + 1)}
            style={({ pressed }) => [
              styles.primaryButton,
              {
                backgroundColor: colors.primary,
                opacity: pressed || saving ? 0.75 : 1,
              },
            ]}
          >
            <Text style={[styles.primaryText, { color: buttonText }]}>
              {isWelcome || lastStep ? 'Get started' : 'Next'}
            </Text>
            <ArrowRight color={buttonText} size={19} />
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  frame: {
    flex: 1,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: 24,
  },
  toolbar: { minHeight: 52, flexDirection: 'row', alignItems: 'center' },
  toolbarButton: {
    minHeight: 44,
    minWidth: 48,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skipButton: { marginLeft: 'auto' },
  toolbarText: { fontSize: 15, fontWeight: '600' },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  logo: { width: 112, height: 112, borderRadius: 27, marginBottom: 30 },
  artworkFrame: {
    width: '100%',
    maxWidth: 390,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    padding: 12,
    marginBottom: 26,
  },
  artwork: { height: '100%', width: '100%' },
  title: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: '800',
    letterSpacing: -0.75,
    textAlign: 'center',
  },
  description: {
    fontSize: 17,
    lineHeight: 25,
    textAlign: 'center',
    maxWidth: 330,
    marginTop: 12,
  },
  footer: { paddingTop: 14, paddingBottom: 18, gap: 18 },
  progress: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  dot: { height: 8, width: 8, borderRadius: 4 },
  activeDot: { width: 24 },
  primaryButton: {
    minHeight: 56,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  primaryText: {
    fontSize: 17,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
  },
});
