import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { AdminApp } from './AdminApp'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <BrowserRouter basename={import.meta.env.BASE_URL}>
    <AdminApp />
  </BrowserRouter>,
)
