import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Route, Routes } from 'react-router'

import { ServerStatus } from './ServerStatus'
import './styles.css'

function App() {
  return (
    <>
      <header className="top-bar">
        <div className="container">
          <Link className="brand" to="/">Лига мастеров</Link>
        </div>
      </header>
      <main className="container content">
        <Routes>
          <Route index element={<ServerStatus />} />
          <Route path="*" element={
            <>
              <h1>Страница не найдена</h1>
              <Link to="/">В администрирование</Link>
            </>
          } />
        </Routes>
      </main>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <BrowserRouter basename={import.meta.env.BASE_URL}>
    <App />
  </BrowserRouter>,
)
