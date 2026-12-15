import { useRef, type ComponentRef } from 'react';
import { AccessibilityInfo, Text } from 'react-native';

export const useModalTitleFocus = () => {
  const titleRef = useRef<ComponentRef<typeof Text>>(null);

  const focusTitle = () => {
    if (titleRef.current) {
      AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus');
    }
  };

  return { titleRef, focusTitle };
};
