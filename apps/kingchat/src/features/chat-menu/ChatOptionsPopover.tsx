import React, { ReactNode } from 'react';
import { Modal, Pressable, View } from 'react-native';

type ChatOptionsPopoverProps = {
  visible: boolean;
  onClose: () => void;
  topInset: number;
  children: ReactNode;
};

/** Compact chat menu. Outside taps and Android hardware Back both dismiss it. */
export function ChatOptionsPopover({ visible, onClose, topInset, children }: ChatOptionsPopoverProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        style={{
          flex: 1,
          backgroundColor: '#0005',
          alignItems: 'flex-end',
          justifyContent: 'flex-start',
          paddingTop: topInset + 62,
          paddingHorizontal: 10,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close chat menu"
          onPress={onClose}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 0,
          }}
        />
        <View pointerEvents="box-none" style={{ alignSelf: 'stretch', alignItems: 'flex-end', zIndex: 1, elevation: 1 }}>
          {children}
        </View>
      </View>
    </Modal>
  );
}
