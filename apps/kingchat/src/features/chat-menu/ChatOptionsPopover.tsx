import React, { ReactNode } from 'react';
import { Modal, Pressable, View, useWindowDimensions } from 'react-native';

type ChatOptionsPopoverProps = {
  visible: boolean;
  onClose: () => void;
  topInset: number;
  anchor?: { x:number; y:number } | null;
  children: ReactNode;
};

/** Compact contextual menu positioned beside the long-pressed chat row. */
export function ChatOptionsPopover({ visible, onClose, topInset, anchor, children }: ChatOptionsPopoverProps) {
  const { width, height } = useWindowDimensions();
  const menuWidth = Math.min(270, width - 16);
  const menuHeight = Math.min(height * 0.78, 440);
  const left = anchor ? Math.max(8, Math.min(anchor.x - 20, width - menuWidth - 8)) : Math.max(8, width - menuWidth - 10);
  const top = anchor ? Math.max(topInset + 8, Math.min(anchor.y - 24, height - menuHeight - 8)) : topInset + 62;

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <View style={{ flex:1, backgroundColor:'#0005' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close chat menu"
          onPress={onClose}
          style={{ position:'absolute', top:0, left:0, right:0, bottom:0, zIndex:0 }}
        />
        <View pointerEvents="box-none" style={{ position:'absolute', left, top, width:menuWidth, maxHeight:menuHeight, zIndex:1, elevation:1 }}>
          {children}
        </View>
      </View>
    </Modal>
  );
}
