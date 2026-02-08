import GLib from 'gi://GLib';

export class Logger {
    constructor(domain, { forceDebug = false } = {}) {
        this._domain = domain;
        this._debugEnabled = this._isDebugEnabled(domain);
        this._forceDebug = !!forceDebug;
    }
    
    _isDebugEnabled(domain) {
        const debugEnv = GLib.getenv('G_MESSAGES_DEBUG');
        if (!debugEnv) return false;
        return debugEnv === 'all' || debugEnv.split(',').includes(domain);
    }
    
    debug(message, context = null) {
        if (!this._debugEnabled && !this._forceDebug) return;
        
        let logMessage = `[${this._domain}] DEBUG: ${message}`;
        if (context) {
            logMessage += ` ${JSON.stringify(context)}`;
        }
        log(logMessage);
    }

    setForceDebug(enabled) {
        this._forceDebug = !!enabled;
    }
    
    info(message) {
        log(`[${this._domain}] ${message}`);
    }
    
    error(message, error = null) {
        const errorMessage = error ? `: ${error.message}` : '';
        const fullMessage = `[${this._domain}] ERROR: ${message}${errorMessage}`;
        if (error instanceof Error) {
            logError(error, fullMessage);
        } else {
            logError(new Error(fullMessage));
        }
    }
    
    warn(message) {
        log(`[${this._domain}] WARNING: ${message}`);
    }
}
