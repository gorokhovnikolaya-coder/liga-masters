import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Route, Routes } from 'react-router'

import { appName, backToAdminLabel, pageNotFoundTitle } from './constants'
import { ServerStatus } from './ServerStatus'
import './styles.css'

function App() {
  return (
    <>
      <header className="top-bar">
        <div className="container">
          <Link className="brand" to="/">
            {appName}
          </Link>
        </div>
      </header>
      <main className="container content">
        <Routes>
          <Route index element={<ServerStatus />} />
          <Route
            path="*"
            element={
              <>
                <h1>{pageNotFoundTitle}</h1>
                <Link to="/">{backToAdminLabel}</Link>
              </>
            }
          />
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
