import { render, screen } from '@testing-library/react'
import App from '../src/App'

test('renders the Shiftlab title', () => {
  render(<App />)
  expect(screen.getByText('Shiftlab')).toBeInTheDocument()
})
