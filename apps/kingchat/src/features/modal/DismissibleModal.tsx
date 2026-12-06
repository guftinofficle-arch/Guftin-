import React, { ReactNode } from 'react';
import { Modal, ModalProps, Pressable, View } from 'react-native';

type DismissibleModalProps = ModalProps & {
  children?: ReactNode;
  dismissOnBackdrop?: boolean;
};

/**
 * Shared modal shell. Transparent, dismissible popups close when the user taps
 * outside their content; Android hardware Back continues through onRequestClose.
 * Full-screen and deliberately non-dismissible dialogs keep their existing behavior.
 */
export function DismissibleModal({
  children,
  transparent,
  onRequestClose,
  dismissOnBackdrop = true,
  ...modalProps
}: DismissibleModalProps) {
  const canDismissFromBackdrop = Boolean(transparent && dismissOnBackdrop && onRequestClose);
  const modalContent = canDismissFromBackdrop && React.isValidElement(children)
    ? React.cloneElement(children as React.ReactElement<any>, { pointerEvents: 'box-none' })
    : children;

  return (
    <Modal
      {...modalProps}
      transparent={transparent}
      onRequestClose={onRequestClose}
    >
      {canDismissFromBackdrop ? (
        <View style={{ flex: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close dialog"
            onPress={onRequestClose}
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
          />
          <View style={{ flex: 1, pointerEvents: 'box-none' }}>
            {modalContent}
          </View>
        </View>
      ) : children}
    </Modal>
  );
}
