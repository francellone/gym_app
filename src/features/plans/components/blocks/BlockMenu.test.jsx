import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import BlockMenu from './BlockMenu'

function setup() {
  const props = { onDuplicate: vi.fn(), onMove: vi.fn(), onRemove: vi.fn() }
  render(<BlockMenu title="Accesorios" canMoveUp={false} canMoveDown {...props} />)
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Acciones de Accesorios' }))
  return { ...props, open }
}

describe('menú del bloque', () => {
  it('ejecuta la acción elegida y se cierra', () => {
    const { open, onMove, onDuplicate, onRemove } = setup()
    open()
    expect(screen.getByRole('button', { name: 'Subir' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Bajar' }))
    expect(onMove).toHaveBeenCalledWith(1)
    expect(screen.queryByRole('button', { name: 'Bajar' })).not.toBeInTheDocument()
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Duplicar bloque' }))
    expect(onDuplicate).toHaveBeenCalledTimes(1)
    expect(onRemove).not.toHaveBeenCalled()
  })

  it('tocar afuera o Escape lo cierra sin hacer nada', () => {
    const { open, onRemove } = setup()
    open()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByText('Eliminar bloque')).not.toBeInTheDocument()
    open()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('Eliminar bloque')).not.toBeInTheDocument()
    expect(onRemove).not.toHaveBeenCalled()
  })
})
