'use client'

import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/context/AuthContext'
import { Input, Button } from '@/components/ui'
import toast from 'react-hot-toast'
import { Eye, EyeOff } from 'lucide-react'

export default function LoginPage() {
  const { user, loading, signIn, signUp, signInWithGoogle, resetPassword } = useAuth()
  const router = useRouter()

  const [mode,     setMode]     = useState('login')

  // Read ?mode=signup from URL on mount (avoids useSearchParams Suspense requirement)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      if (params.get('mode') === 'signup') setMode('signup')
    }
  }, [])
  const [email,    setEmail]    = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [name,     setName]     = useState('')
  const [bizName,  setBizName]  = useState('')
  const [busy,     setBusy]     = useState(false)
  const [googleBusy, setGoogleBusy] = useState(false)
  const [errors,   setErrors]   = useState({})
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [failedAttempts, setFailedAttempts] = useState(0)
  const [signupLang, setSignupLang] = useState('en')
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [crewInvite, setCrewInvite] = useState(null)   // { token, businessName, inviteName, inviteEmail }

  const [websiteUrl, setWebsiteUrl] = useState('') // honeypot — should stay empty
  const signupShownAt = useRef(null)

  // When the signup form first became visible (it renders null while loading).
  useEffect(() => {
    if (!loading && mode === 'signup' && !signupShownAt.current) signupShownAt.current = Date.now()
  }, [loading, mode])

  const isEs = mode === 'signup' && signupLang === 'es'

  // Crew-invite signup: /crew/join stashed a token for a not-logged-in invitee.
  // Switch to a SCOPED signup (name + password only — no business name) and
  // pre-fill from the invite so a brand-new worker (a kid) barely types anything.
  // Owner signup is untouched when there's no token.
  useEffect(() => {
    if (typeof window === 'undefined') return
    let token = null
    try { token = sessionStorage.getItem('ys_crew_join_token') } catch {}
    if (!token) return
    setMode('signup')
    fetch(`/api/crew/invite-info?token=${encodeURIComponent(token)}`)
      .then(r => r.json())
      .then(info => {
        if (!info?.ok) return
        setCrewInvite({ token, ...info })
        if (info.inviteName)  setName(n => n || info.inviteName)
        if (info.inviteEmail) setEmail(e => e || info.inviteEmail)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (loading || !user) return
    // A crew invitee returns to /crew/join to auto-accept; everyone else → dashboard.
    let token = null
    try { token = sessionStorage.getItem('ys_crew_join_token') } catch {}
    router.replace(token ? '/crew/join' : '/dashboard')
  }, [user, loading, router])

  function clearError(field) {
    if (errors[field]) setErrors(prev => ({ ...prev, [field]: null }))
  }

  function validate() {
    const e = {}
    if (!email)                               e.email    = isEs ? 'Correo requerido' : 'Email is required'
    else if (!email.includes('@'))            e.email    = isEs ? 'Correo inválido' : 'Enter a valid email'
    if (mode !== 'reset' && !password)        e.password = isEs ? 'Contraseña requerida' : 'Password is required'
    else if (mode !== 'reset' && password.length < 8) e.password = isEs ? 'Mínimo 8 caracteres' : 'Min 8 characters'
    if (mode === 'signup' && !confirmPassword)            e.confirmPassword = isEs ? 'Confirma tu contraseña' : 'Please confirm your password'
    else if (mode === 'signup' && password !== confirmPassword) e.confirmPassword = isEs ? 'Las contraseñas no coinciden' : "Passwords don't match"
    if (mode === 'signup' && !name)           e.name     = isEs ? 'Tu nombre es requerido' : 'Your name is required'
    if (mode === 'signup' && !crewInvite && !bizName) e.bizName = isEs ? 'Nombre del negocio es requerido' : 'Business name is required'
    if (mode === 'signup' && !termsAccepted)  e.terms    = isEs ? 'Debes aceptar los Términos y la Política de Privacidad' : 'You must accept the Terms and Privacy Policy'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!validate()) return
    if (mode === 'login' && failedAttempts >= 5) {
      toast.error('Too many failed attempts. Please wait a moment before trying again.')
      return
    }
    setBusy(true)
    try {
      if (mode === 'login') {
        await signIn(email, password)
        setFailedAttempts(0)
        router.replace('/dashboard')
      } else if (mode === 'signup') {
        if (typeof window !== 'undefined') window.localStorage.setItem('yardsync_lang', signupLang)
        // Crew invitee: no business of their own → blank business name; return to
        // /crew/join to auto-accept. Owner signup keeps its business name + dashboard.
        // Never tell a bot why: signup proceeds normally either way.
        const signupFlags = []
        if (websiteUrl.trim()) signupFlags.push('honeypot')
        if (signupShownAt.current && Date.now() - signupShownAt.current < 3000) signupFlags.push('too_fast')
        await signUp(email, password, name, crewInvite ? '' : bizName, signupLang, signupFlags)
        router.replace(crewInvite ? '/crew/join' : '/dashboard')
      } else {
        await resetPassword(email)
        toast.success('Reset link sent to your email')
        setMode('login')
      }
    } catch (err) {
      if (mode === 'login') setFailedAttempts(prev => prev + 1)
      const msg =
        err.code === 'auth/user-not-found'       ? 'Invalid email or password' :
        err.code === 'auth/wrong-password'        ? 'Invalid email or password' :
        err.code === 'auth/invalid-credential'    ? 'Invalid email or password' :
        err.code === 'auth/email-already-in-use'  ? 'Email already registered' :
        'Invalid email or password'
      toast.error(msg)
    } finally {
      setBusy(false)
    }
  }

  async function handleGoogle() {
    // In signup mode, Google is also an account-creation path — require the same
    // affirmative Terms acceptance before continuing.
    if (mode === 'signup' && !termsAccepted) {
      setErrors(prev => ({ ...prev, terms: isEs ? 'Debes aceptar los Términos y la Política de Privacidad' : 'You must accept the Terms and Privacy Policy' }))
      toast.error(isEs ? 'Acepta los Términos para continuar' : 'Please accept the Terms to continue')
      return
    }
    setGoogleBusy(true)
    try {
      await signInWithGoogle()
      router.replace(crewInvite ? '/crew/join' : '/dashboard')
    } catch (err) {
      toast.error('Google sign-in failed — try again')
    } finally {
      setGoogleBusy(false)
    }
  }

  function switchMode(newMode) {
    setMode(newMode)
    setErrors({})
    setShowPassword(false)
    setShowConfirmPassword(false)
    setConfirmPassword('')
    setTermsAccepted(false)
    if (newMode === 'signup') setPassword('')
  }

  if (loading) return null

  return (
    <div className="min-h-screen bg-gradient-to-br from-brand-800 via-brand-700 to-brand-600 flex flex-col items-center justify-center px-5 py-10">
      <div className="flex flex-col items-center mb-8">
        <div className="w-16 h-16 rounded-2xl bg-white/10 backdrop-blur border border-white/20 flex items-center justify-center mb-3">
          <img src="/logo-mark-white.png" alt="YardSync" className="w-[30px] h-[30px]" />
        </div>
        <h1 className="text-3xl font-display text-white tracking-tight">YardSync</h1>
        <p className="text-brand-200 text-sm mt-1">
          {mode === 'login'  ? 'Sign in to your account' :
           mode === 'signup' ? (crewInvite
             ? (isEs ? `Únete al equipo${crewInvite.businessName ? ` de ${crewInvite.businessName}` : ''}` : `Join${crewInvite.businessName ? ` ${crewInvite.businessName}` : ' the crew'}`)
             : (isEs ? 'Crea tu cuenta' : 'Create your account')) :
                               'Reset your password'}
        </p>
      </div>

      <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl p-6">

        {mode !== 'reset' && (
          <>
            <button
              onClick={handleGoogle}
              disabled={googleBusy}
              className="w-full flex items-center justify-center gap-3 border border-gray-200 rounded-xl py-2.5 px-4 text-[14px] font-medium text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-50"
            >
              {googleBusy ? (
                <span className="w-4 h-4 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
              ) : (
                <svg width="18" height="18" viewBox="0 0 18 18">
                  <path fill="#4285F4" d="M16.51 8H8.98v3h4.3c-.18 1-.74 1.48-1.6 2.04v2.01h2.6a7.8 7.8 0 0 0 2.38-5.88c0-.57-.05-.66-.15-1.18z"/>
                  <path fill="#34A853" d="M8.98 17c2.16 0 3.97-.72 5.3-1.94l-2.6-2a4.8 4.8 0 0 1-7.18-2.54H1.83v2.07A8 8 0 0 0 8.98 17z"/>
                  <path fill="#FBBC05" d="M4.5 10.52a4.8 4.8 0 0 1 0-3.04V5.41H1.83a8 8 0 0 0 0 7.18l2.67-2.07z"/>
                  <path fill="#EA4335" d="M8.98 4.18c1.17 0 2.23.4 3.06 1.2l2.3-2.3A8 8 0 0 0 1.83 5.4L4.5 7.49a4.77 4.77 0 0 1 4.48-3.3z"/>
                </svg>
              )}
              Continue with Google
            </button>

            <div className="flex items-center gap-3 my-4">
              <div className="flex-1 h-px bg-gray-100" />
              <span className="text-[12px] text-gray-400">or</span>
              <div className="flex-1 h-px bg-gray-100" />
            </div>
          </>
        )}

        {failedAttempts >= 5 && mode === 'login' && (
          <div className="bg-red-50 border border-red-100 rounded-xl p-3 mb-4">
            <p className="text-[13px] text-red-700 font-medium">
              Too many failed attempts. Please wait a moment before trying again.
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {mode === 'signup' && crewInvite && (
            <div className="bg-brand-50 border border-brand-100 rounded-xl px-3.5 py-3">
              <p className="text-[13px] text-brand-800 font-medium">
                {isEs
                  ? `Te uniste al equipo${crewInvite.businessName ? ` de ${crewInvite.businessName}` : ''}.`
                  : `You're joining${crewInvite.businessName ? ` ${crewInvite.businessName}` : ' a crew'} as a team member.`}
              </p>
              <p className="text-[12px] text-brand-700/80 mt-0.5">
                {isEs ? 'Solo crea una contraseña — verás los trabajos que te asignen.' : 'Just set a password — you’ll see the jobs assigned to you.'}
              </p>
            </div>
          )}
          {mode === 'signup' && (
            <>
              {/* Honeypot — same pattern as the /join intake form: off-screen for
                  humans + assistive tech, bots fill every field they see. */}
              <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', height: 0, width: 0, overflow: 'hidden' }}>
                <label>
                  Website URL
                  <input
                    type="text"
                    name="website_url"
                    tabIndex={-1}
                    autoComplete="off"
                    value={websiteUrl}
                    onChange={e => setWebsiteUrl(e.target.value)}
                  />
                </label>
              </div>
              {/* Language toggle */}
              <div className="flex rounded-xl overflow-hidden border border-gray-200">
                <button
                  type="button"
                  onClick={() => setSignupLang('en')}
                  className={`flex-1 py-2 text-[13px] font-medium transition-colors ${signupLang === 'en' ? 'bg-brand-600 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => setSignupLang('es')}
                  className={`flex-1 py-2 text-[13px] font-medium transition-colors ${signupLang === 'es' ? 'bg-brand-600 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}
                >
                  Español
                </button>
              </div>
              <Input
                label={isEs ? 'Tu nombre' : 'Your name'}
                type="text"
                placeholder="Marco Rodriguez"
                value={name}
                onChange={e => { setName(e.target.value); clearError('name') }}
                error={errors.name}
              />
              {!crewInvite && (
                <Input
                  label={isEs ? 'Nombre del negocio' : 'Business name'}
                  type="text"
                  placeholder="Rodriguez Lawn Care"
                  value={bizName}
                  onChange={e => { setBizName(e.target.value); clearError('bizName') }}
                  error={errors.bizName}
                />
              )}
            </>
          )}
          <Input
            label={isEs ? 'Correo electrónico' : 'Email'}
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={e => { setEmail(e.target.value); clearError('email') }}
            error={errors.email}
            autoCapitalize="none"
          />
          {mode !== 'reset' && (
            <div className="relative">
              <Input
                label={isEs ? 'Contraseña' : 'Password'}
                type={showPassword ? 'text' : 'password'}
                placeholder={mode === 'signup' ? (isEs ? 'Mínimo 8 caracteres' : 'Min 8 characters') : '••••••••'}
                value={password}
                onChange={e => { setPassword(e.target.value); clearError('password'); clearError('confirmPassword') }}
                error={errors.password}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-[34px] text-gray-400 hover:text-gray-600 transition-colors"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          )}
          {mode === 'signup' && (
            <div className="relative">
              <Input
                label={isEs ? 'Confirmar contraseña' : 'Confirm password'}
                type={showConfirmPassword ? 'text' : 'password'}
                placeholder={isEs ? 'Repite tu contraseña' : 'Re-enter password'}
                value={confirmPassword}
                onChange={e => { setConfirmPassword(e.target.value); clearError('confirmPassword') }}
                error={errors.confirmPassword}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-[34px] text-gray-400 hover:text-gray-600 transition-colors"
              >
                {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          )}
          {mode === 'signup' && (
            <div>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={e => { setTermsAccepted(e.target.checked); clearError('terms') }}
                  className="mt-0.5 w-4 h-4 accent-brand-600 flex-shrink-0"
                />
                <span className="text-[12px] text-gray-600 leading-snug">
                  {isEs ? 'Acepto los ' : 'I agree to the '}
                  <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-brand-600 font-medium hover:underline">
                    {isEs ? 'Términos y Condiciones' : 'Terms of Service'}
                  </a>
                  {isEs ? ' y la ' : ' and '}
                  <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-brand-600 font-medium hover:underline">
                    {isEs ? 'Política de Privacidad' : 'Privacy Policy'}
                  </a>.
                </span>
              </label>
              {errors.terms && <p className="text-[12px] text-red-500 mt-1">{errors.terms}</p>}
            </div>
          )}
          <Button type="submit" loading={busy} fullWidth size="lg" className="mt-1">
            {mode === 'login'  ? 'Sign In' :
             mode === 'signup' ? (isEs ? 'Crear cuenta' : 'Create Account') :
                                 'Send Reset Link'}
          </Button>
        </form>

        <div className="flex flex-col items-center gap-2 mt-5 pt-4 border-t border-gray-100">
          {mode === 'login' && (
            <>
              <button
                onClick={() => switchMode('reset')}
                className="text-[13px] text-gray-400 hover:text-brand-600 transition-colors"
              >
                Forgot password?
              </button>
              <button
                onClick={() => switchMode('signup')}
                className="text-[13px] text-brand-600 font-medium hover:underline"
              >
                Create an account
              </button>
            </>
          )}
          {mode !== 'login' && (
            <button
              onClick={() => switchMode('login')}
              className="text-[13px] text-brand-600 font-medium hover:underline"
            >
              {isEs ? 'Volver a iniciar sesión' : 'Back to sign in'}
            </button>
          )}
        </div>
      </div>

      <p className="text-brand-300 text-xs mt-6 text-center">
        Powered by YardSync · A JNew Technologies platform
      </p>
    </div>
  )
}
