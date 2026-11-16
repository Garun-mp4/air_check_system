// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AvatarCropDialog from './AvatarCropDialog'

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  Object.assign(globalThis, { React: actual })
  return actual
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  document.body.style.overflow = ''
})

describe('avatar crop dialog', () => {
  it('enables saving an image that finished loading before the effect runs', () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(640)
    render(createElement(AvatarCropDialog, {
      source: { url: 'blob:cached-avatar', width: 640, height: 480, fileName: 'replacement.jpg' },
      busy: false,
      onCancel: vi.fn(),
      onSave: vi.fn(),
    }))
    expect((screen.getByRole('button', { name: 'Установить аватар' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('waits for each new image to load and keeps failed images disabled', () => {
    const props = {
      source: { url: 'blob:first-avatar', width: 640, height: 480, fileName: 'first.jpg' },
      busy: false, onCancel: vi.fn(), onSave: vi.fn(),
    }
    const { rerender } = render(createElement(AvatarCropDialog, props))
    const button = screen.getByRole('button', { name: 'Установить аватар' }) as HTMLButtonElement
    const image = screen.getByRole('dialog').querySelector('img')!
    expect(button.disabled).toBe(true)
    fireEvent.load(image)
    expect(button.disabled).toBe(false)
    rerender(createElement(AvatarCropDialog, { ...props, source: { ...props.source, url: 'blob:second-avatar' } }))
    expect(button.disabled).toBe(true)
    fireEvent.error(image)
    expect(button.disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toContain('Не удалось открыть изображение')
    fireEvent.load(image)
    expect(button.disabled).toBe(false)
    rerender(createElement(AvatarCropDialog, { ...props, source: { ...props.source, url: 'blob:second-avatar' }, busy: true }))
    expect(button.disabled).toBe(true)
  })

  it('supports keyboard repositioning, zoom and cancellation', () => {
    const onCancel = vi.fn()
    const onSave = vi.fn()
    render(
      createElement(AvatarCropDialog, {
        source: { url: 'blob:test-avatar', width: 640, height: 480, fileName: 'portrait.jpg' },
        busy: false,
        onCancel,
        onSave,
      }),
    )

    const stage = screen.getByRole('group', { name: /область кадрирования/i })
    const image = screen.getByRole('dialog').querySelector('img')
    expect(image).not.toBeNull()
    const initialLeft = image?.getAttribute('style')

    fireEvent.keyDown(stage, { key: 'ArrowRight' })
    expect(image?.getAttribute('style')).not.toBe(initialLeft)

    fireEvent.change(screen.getByRole('slider', { name: 'Масштаб изображения' }), { target: { value: '2' } })
    expect(screen.getByText('2.0×')).not.toBeNull()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('prevents closing while the avatar is being saved', () => {
    const onCancel = vi.fn()
    render(
      createElement(AvatarCropDialog, {
        source: { url: 'blob:test-avatar', width: 480, height: 480, fileName: 'portrait.jpg' },
        busy: true,
        onCancel,
        onSave: vi.fn(),
      }),
    )

    fireEvent.keyDown(document, { key: 'Escape' })
    for (const button of screen.getAllByRole('button', { name: 'Отмена' })) {
      expect((button as HTMLButtonElement).disabled).toBe(true)
    }
    expect(onCancel).not.toHaveBeenCalled()
  })
})
