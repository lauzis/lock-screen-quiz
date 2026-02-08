import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Logger} from './lib/logger.js';
import {renderMultipleChoiceQuestion} from './lib/questionRenderers/multipleChoice.js';
import {renderWordDecodeQuestion} from './lib/questionRenderers/wordDecode.js';

const QUIZ_CHECK_INTERVAL_SECONDS = 5 * 60;

export default class QuizLockScreenExtension extends Extension {
    enable() {
        this._logger = new Logger('lock-screen-quiz');
        this._settings = this.getSettings();

        this._settings.set_int64('last-login-ts', Math.floor(Date.now() / 1000));

        this._settingsChangedId = this._settings.connect('changed::testing-enabled', () => {
            this._syncTestingIndicator();
        });
        this._secondaryModeChangedId = this._settings.connect('changed::secondary-monitor-mode', () => {
            if (this._quizOverlay) {
                this._updateOverlayGeometry();
            }
        });

        this._syncTestingIndicator();
        this._syncDebugLogging();
        this._connectLockStatusMonitor();
        this._startQuizTimer();
        this._checkAndShowQuiz();

        this._logger.info('Lock Screen Quiz enabled');
    }

    disable() {
        this._stopQuizTimer();
        this._disconnectLockStatusMonitor();
        this._removeTestingIndicator();

        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = null;
        }
        if (this._secondaryModeChangedId) {
            this._settings.disconnect(this._secondaryModeChangedId);
            this._secondaryModeChangedId = null;
        }

        this._logger.info('Lock Screen Quiz disabled');

        this._settings = null;
        this._logger = null;
    }

    _connectLockStatusMonitor() {
        if (this._lockStatusChangedId || !Main.screenShield?.connect) {
            return;
        }
        this._lockStatusChangedId = Main.screenShield.connect('lock-status-changed', (shield, locked) => {
            const isLocked = typeof locked === 'boolean' ? locked : shield?.locked;
            if (isLocked === false) {
                this._checkAndShowQuiz();
            }
        });
    }

    _disconnectLockStatusMonitor() {
        if (this._lockStatusChangedId && Main.screenShield) {
            Main.screenShield.disconnect(this._lockStatusChangedId);
        }
        this._lockStatusChangedId = null;
    }

    _startQuizTimer() {
        if (this._quizCheckId) {
            return;
        }
        this._quizCheckId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            QUIZ_CHECK_INTERVAL_SECONDS,
            () => {
                this._checkAndShowQuiz();
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    _stopQuizTimer() {
        if (this._quizCheckId) {
            GLib.source_remove(this._quizCheckId);
            this._quizCheckId = null;
        }
    }

    _checkAndShowQuiz() {
        if (this._quizOverlay) {
            return;
        }
        if (this._shouldShowQuiz()) {
            this._showQuizOverlay({ testing: false });
        }
    }

    _syncTestingIndicator() {
        const enabled = this._settings.get_boolean('testing-enabled');
        if (enabled && !this._settings.get_boolean('allow-skip-quiz')) {
            this._settings.set_boolean('allow-skip-quiz', true);
        }
        if (enabled) {
            this._addTestingIndicator();
        } else {
            this._removeTestingIndicator();
        }
        this._syncDebugLogging();
    }

    _isDevelopmentBuild() {
        try {
            return Gio.File.new_for_path(`${this.path}/.git`).query_exists(null);
        } catch (error) {
            return false;
        }
    }

    _syncDebugLogging() {
        if (!this._logger) {
            return;
        }
        const devBuild = this._isDevelopmentBuild();
        const testingEnabled = this._settings?.get_boolean('testing-enabled') ?? false;
        this._logger.setForceDebug(devBuild || testingEnabled);
    }

    _addTestingIndicator() {
        if (this._testIndicator) {
            return;
        }

        this._testIndicator = new PanelMenu.Button(0.0, 'Lock Screen Quiz Test');
        const icon = new St.Icon({
            icon_name: 'dialog-question-symbolic',
            style_class: 'system-status-icon',
        });
        this._testIndicator.add_child(icon);

        const launchItem = new PopupMenu.PopupMenuItem('Launch Quiz');
        launchItem.connect('activate', () => {
            this._showTestOverlay();
        });
        this._testIndicator.menu.addMenuItem(launchItem);

        const settingsItem = new PopupMenu.PopupMenuItem('Settings');
        settingsItem.connect('activate', () => {
            if (typeof this.openPreferences === 'function') {
                this.openPreferences();
            }
        });
        this._testIndicator.menu.addMenuItem(settingsItem);

        Main.panel.addToStatusArea('lock-screen-quiz-test', this._testIndicator, 0, 'right');
        this._logger.debug('Testing indicator added');
    }

    _removeTestingIndicator() {
        if (this._testIndicator) {
            this._testIndicator.destroy();
            this._testIndicator = null;
            this._logger.debug('Testing indicator removed');
        }
        this._hideQuizOverlay();
    }

    _showTestOverlay() {
        this._showQuizOverlay({ testing: true });
    }

    _showQuizOverlay({ testing }) {
        if (this._quizOverlay) {
            return;
        }

        this._quizOverlay = new St.Widget({
            reactive: true,
            can_focus: true,
            track_hover: true,
            style_class: 'lock-screen-quiz-overlay',
            layout_manager: new Clutter.FixedLayout(),
            x_expand: true,
            y_expand: true,
        });
        this._quizKeyPressId = this._quizOverlay.connect('key-press-event', (_actor, event) => {
            return this._handleQuizKeyPress(event);
        });

        this._primaryContainer = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            x_expand: true,
            y_expand: true,
        });
        this._mirrorOverlays = [];

        const layout = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const content = new St.BoxLayout({
            vertical: true,
            style_class: 'lock-screen-quiz-quiz',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._quizProgressLabel = new St.Label({
            style_class: 'lock-screen-quiz-progress',
        });

        this._quizImage = new St.Bin({
            style_class: 'lock-screen-quiz-image',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._quizImage.visible = false;

        this._quizQuestionLabel = new St.Label({
            style_class: 'lock-screen-quiz-question',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._configureMultilineLabel(this._quizQuestionLabel);

        const answersGrid = new Clutter.GridLayout({
            row_spacing: 10,
            column_spacing: 10,
            column_homogeneous: true,
        });
        this._quizAnswersBox = new St.Widget({
            layout_manager: answersGrid,
            style_class: 'lock-screen-quiz-answers',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });

        this._quizStatusLabel = new St.Label({
            style_class: 'lock-screen-quiz-status',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._configureMultilineLabel(this._quizStatusLabel);

        content.add_child(this._quizProgressLabel);
        content.add_child(this._quizImage);
        content.add_child(this._quizQuestionLabel);
        content.add_child(this._quizAnswersBox);
        content.add_child(this._quizStatusLabel);

        layout.add_child(content);
        this._primaryContainer.add_child(layout);
        this._quizOverlay.add_child(this._primaryContainer);

        const allowSkip = this._settings.get_boolean('allow-skip-quiz');
        if (allowSkip) {
            const skipButton = new St.Button({
                label: 'Skip Quiz',
                style_class: 'lock-screen-quiz-skip-button',
                x_align: Clutter.ActorAlign.END,
                y_align: Clutter.ActorAlign.END,
                x_expand: true,
                y_expand: true,
                reactive: true,
                can_focus: true,
                track_hover: true,
            });
            skipButton.set_x_align(Clutter.ActorAlign.END);
            skipButton.set_y_align(Clutter.ActorAlign.END);
            skipButton.set_x_expand(true);
            skipButton.set_y_expand(true);

            skipButton.connect('clicked', () => {
                this._settings.set_int64('last-quiz-finished-ts', Math.floor(Date.now() / 1000));
                this._hideQuizOverlay();
                return Clutter.EVENT_STOP;
            });

            this._primaryContainer.add_child(skipButton);
        }

        Main.layoutManager.addChrome(this._quizOverlay, { trackFullscreen: true });
        this._updateOverlayGeometry();
        this._overlayMonitorChangedId = Main.layoutManager.connect('monitors-changed', () => {
            this._updateOverlayGeometry();
        });
        if (!this._modalGrabbed) {
            try {
                const actionMode = Shell?.ActionMode?.LOCK_SCREEN ?? Shell?.ActionMode?.ALL;
                if (actionMode) {
                    this._modalGrabbed = Main.pushModal(this._quizOverlay, { actionMode });
                } else {
                    this._modalGrabbed = Main.pushModal(this._quizOverlay);
                }
            } catch (error) {
                this._logger.warn(`Failed to grab modal input: ${error}`);
                this._modalGrabbed = false;
            }
        }
        if (!this._stageKeyPressId) {
            this._stageKeyPressId = global.stage.connect('captured-event', (_actor, event) => {
                if (!this._quizOverlay) {
                    return Clutter.EVENT_PROPAGATE;
                }
                if (event?.type && typeof event.type === 'function') {
                    if (event.type() !== Clutter.EventType.KEY_PRESS) {
                        return Clutter.EVENT_PROPAGATE;
                    }
                } else if (event?.get_event_type && event.get_event_type() !== Clutter.EventType.KEY_PRESS) {
                    return Clutter.EVENT_PROPAGATE;
                }
                return this._handleQuizKeyPress(event);
            });
        }
        this._quizOverlay.grab_key_focus();

        this._startQuiz({ testing });
        this._logger.debug(testing ? 'Testing quiz overlay shown' : 'Quiz overlay shown');
    }

    _hideQuizOverlay() {
        if (this._quizOverlay) {
            if (this._overlayMonitorChangedId) {
                Main.layoutManager.disconnect(this._overlayMonitorChangedId);
                this._overlayMonitorChangedId = null;
            }
            if (this._modalGrabbed) {
                try {
                    Main.popModal(this._quizOverlay);
                } catch (error) {
                    this._logger.warn(`Failed to release modal input: ${error}`);
                }
                this._modalGrabbed = false;
            }
            if (this._stageKeyPressId) {
                global.stage.disconnect(this._stageKeyPressId);
                this._stageKeyPressId = null;
            }
            if (this._quizKeyPressId) {
                this._quizOverlay.disconnect(this._quizKeyPressId);
                this._quizKeyPressId = null;
            }
            this._clearMirrorOverlays();
            this._quizOverlay.destroy();
            this._quizOverlay = null;
            this._primaryContainer = null;
            this._quizProgressLabel = null;
            this._quizImage = null;
            this._quizQuestionLabel = null;
            this._quizAnswersBox = null;
            this._quizStatusLabel = null;
            this._nextButton = null;
            this._currentAnswerButtons = null;
            this._quizExplanationLabel = null;
            this._quizState = null;
            this._logger.debug('Quiz overlay hidden');
        }
    }

    _updateOverlayGeometry() {
        if (!this._quizOverlay) {
            return;
        }
        this._quizOverlay.set_position(0, 0);
        this._quizOverlay.set_size(global.stage.width, global.stage.height);

        const display = global.display;
        const primaryIndex = display.get_primary_monitor();
        const primaryGeometry = display.get_monitor_geometry(primaryIndex);
        if (this._primaryContainer) {
            this._primaryContainer.set_position(primaryGeometry.x, primaryGeometry.y);
            this._primaryContainer.set_size(primaryGeometry.width, primaryGeometry.height);
        }
        this._syncSecondaryOverlays(primaryIndex);
    }

    _clearMirrorOverlays() {
        if (!this._mirrorOverlays) {
            return;
        }
        for (const overlay of this._mirrorOverlays) {
            overlay.destroy();
        }
        this._mirrorOverlays = [];
    }

    _syncSecondaryOverlays(primaryIndex) {
        this._clearMirrorOverlays();
        if (!this._quizOverlay || !this._primaryContainer) {
            return;
        }
        const mode = this._settings.get_string('secondary-monitor-mode');
        if (mode !== 'mirror') {
            return;
        }
        const display = global.display;
        const monitorCount = display.get_n_monitors();
        if (monitorCount <= 1) {
            return;
        }
        for (let i = 0; i < monitorCount; i += 1) {
            if (i === primaryIndex) {
                continue;
            }
            const geometry = display.get_monitor_geometry(i);
            const clone = new Clutter.Clone({
                source: this._primaryContainer,
                reactive: false,
            });
            clone.set_position(geometry.x, geometry.y);
            clone.set_size(geometry.width, geometry.height);
            this._quizOverlay.add_child(clone);
            this._mirrorOverlays.push(clone);
        }
    }

    _shouldShowQuiz() {
        const intervalMinutes = this._settings.get_int('lock-interval-minutes');
        if (intervalMinutes <= 0) {
            return false;
        }
        const lastQuiz = this._settings.get_int64('last-quiz-finished-ts');
        if (lastQuiz === 0) {
            return true;
        }
        const nowSeconds = Math.floor(Date.now() / 1000);
        const deltaSeconds = nowSeconds - lastQuiz;
        return deltaSeconds >= intervalMinutes * 60;
    }

    _startQuiz({ testing }) {
        const rawQuestions = this._loadQuestions();
        if (rawQuestions.length === 0) {
            this._showNoQuestions(testing);
            return;
        }

        const answerStats = this._loadAnswerStats();
        let availableQuestions = rawQuestions.filter((question) => !this._isQuestionAnsweredCorrectly(answerStats, question.id));
        if (availableQuestions.length === 0) {
            this._resetAnswerStats();
            availableQuestions = rawQuestions;
        }

        const questionCount = this._settings.get_int('quiz-question-count');
        const selected = this._pickQuestions(availableQuestions, questionCount);
        if (selected.length === 0) {
            this._showNoQuestions(testing);
            return;
        }

        this._quizState = {
            testing,
            questions: selected,
            index: 0,
            correct: 0,
            selectedIndex: null,
            revealed: false,
            answerStats,
        };

        this._quizStatusLabel.set_text('');
        this._renderCurrentQuestion();
    }

    _normalizeLocale(locale) {
        if (!locale) {
            return '';
        }
        return locale.split('.')[0].split('@')[0];
    }

    _getPreferredLocale() {
        const preferred = this._settings?.get_string('preferred-language') ?? '';
        if (preferred) {
            return preferred;
        }
        const languages = GLib.get_language_names();
        if (languages && languages.length > 0) {
            return languages[0];
        }
        return '';
    }

    _getQuestionFileCandidates() {
        const candidates = [];
        const locale = this._normalizeLocale(this._getPreferredLocale());
        if (locale) {
            candidates.push(`${this.path}/data/${locale}.questions.json`);
            const base = locale.split(/[-_]/)[0];
            if (base && base !== locale) {
                candidates.push(`${this.path}/data/${base}.questions.json`);
            }
        }
        candidates.push(`${this.path}/data/questions.json`);
        return candidates;
    }

    _loadQuestions() {
        const preferredSetting = this._settings?.get_string('preferred-language') ?? '';
        const preferredLocale = this._normalizeLocale(this._getPreferredLocale());
        const candidates = this._getQuestionFileCandidates();
        this._logger?.debug(`Preferred language setting: ${preferredSetting || '(system default)'}`);
        this._logger?.debug(`Resolved locale: ${preferredLocale || '(none)'}`);
        this._logger?.debug(`Question file candidates: ${JSON.stringify(candidates)}`);
        let selectedPath = '';
        for (const path of candidates) {
            if (Gio.File.new_for_path(path).query_exists(null)) {
                selectedPath = path;
                break;
            }
        }
        if (!selectedPath) {
            this._logger.error('No questions file found');
            return [];
        }
        this._logger.debug(`Loading questions from ${selectedPath}`);
        const file = Gio.File.new_for_path(selectedPath);
        let contents;
        try {
            const [ok, bytes] = file.load_contents(null);
            if (!ok) {
                this._logger.error(`Failed to load ${selectedPath}`);
                return [];
            }
            contents = new TextDecoder('utf-8').decode(bytes);
        } catch (error) {
            this._logger.error(`Error reading ${selectedPath}: ${error}`);
            return [];
        }

        let data;
        try {
            data = JSON.parse(contents);
        } catch (error) {
            this._logger.error(`Invalid JSON in ${selectedPath}: ${error}`);
            return [];
        }

        if (!Array.isArray(data)) {
            this._logger.error(`${selectedPath} must be an array`);
            return [];
        }

        const questions = [];
        for (const item of data) {
            if (!item || typeof item !== 'object') {
                continue;
            }
            if (typeof item.id !== 'string' || item.id.trim().length === 0) {
                continue;
            }

            const questionText = typeof item.question === 'string' ? item.question : '';
            if (item.type === 'language-word-decode') {
                if (!questionText) {
                    continue;
                }
                if (typeof item.native_word !== 'string' || typeof item.foreign_word !== 'string') {
                    continue;
                }
                if (typeof item.native_language !== 'string' || typeof item.foreign_language !== 'string') {
                    continue;
                }
                questions.push({
                    id: item.id.trim(),
                    type: item.type,
                    question: questionText,
                    nativeLanguage: item.native_language,
                    foreignLanguage: item.foreign_language,
                    nativeWord: item.native_word,
                    foreignWord: item.foreign_word,
                    explanation: typeof item.explanation === 'string' ? item.explanation : '',
                });
                continue;
            }

            if (item.type !== 'choice' && item.type !== 'image') {
                continue;
            }
            if (!questionText) {
                continue;
            }
            if (typeof item.correct !== 'string') {
                continue;
            }
            if (!Array.isArray(item.wrong)) {
                continue;
            }
            const wrong = item.wrong.filter((answer) => typeof answer === 'string');
            if (wrong.length === 0) {
                continue;
            }
            const image = typeof item.image === 'string' ? item.image : '';
            questions.push({
                id: item.id.trim(),
                type: item.type,
                question: questionText,
                correct: item.correct,
                wrong,
                explanation: typeof item.explanation === 'string' ? item.explanation : '',
                image,
            });
        }

        return questions;
    }

    _pickQuestions(questions, count) {
        const shuffled = this._shuffle([...questions]);
        const selected = shuffled.slice(0, Math.max(1, Math.min(count, shuffled.length)));
        return selected.map((question) => {
            if (question.type === 'language-word-decode') {
                const foreignLetters = Array.from(question.foreignWord);
                const shuffledLetters = this._shuffle([...foreignLetters]);
                return {
                    ...question,
                    foreignLetters,
                    shuffledLetters,
                };
            }
            const wrong = this._shuffle([...question.wrong]).slice(0, 3);
            const answers = this._shuffle([...wrong, question.correct]);
            const correctIndex = answers.indexOf(question.correct);
            return {
                id: question.id,
                type: question.type,
                question: question.question,
                answers,
                correctIndex,
                explanation: question.explanation,
                image: question.image,
            };
        });
    }

    _shuffle(items) {
        for (let i = items.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            [items[i], items[j]] = [items[j], items[i]];
        }
        return items;
    }

    _renderCurrentQuestion() {
        const state = this._quizState;
        if (!state) {
            return;
        }
        const total = state.questions.length;
        const current = state.questions[state.index];

        this._quizProgressLabel.set_text(`Question ${state.index + 1} of ${total}`);
        this._quizQuestionLabel.set_text(current.question);
        this._setQuestionImage(current.type === 'image' ? current.image : '');
        this._quizStatusLabel.set_text('');
        state.selectedIndex = null;
        state.revealed = false;
        state.wordDecode = null;
        this._currentAnswerButtons = [];
        this._nextButton = null;
        this._primaryActionButton = null;
        this._primaryActionHandler = null;
        this._quizExplanationLabel = null;

        for (const child of this._quizAnswersBox.get_children()) {
            child.destroy();
        }

        if (current.type === 'language-word-decode') {
            renderWordDecodeQuestion(this, current);
            return;
        }

        renderMultipleChoiceQuestion(this, current);
    }

    _getAnswerHotkeyIndex(symbol) {
        const keyMap = [
            [Clutter.KEY_a, Clutter.KEY_A, Clutter.KEY_1, Clutter.KEY_KP_1],
            [Clutter.KEY_b, Clutter.KEY_B, Clutter.KEY_2, Clutter.KEY_KP_2],
            [Clutter.KEY_c, Clutter.KEY_C, Clutter.KEY_3, Clutter.KEY_KP_3],
            [Clutter.KEY_d, Clutter.KEY_D, Clutter.KEY_4, Clutter.KEY_KP_4],
            [Clutter.KEY_e, Clutter.KEY_E, Clutter.KEY_5, Clutter.KEY_KP_5],
            [Clutter.KEY_f, Clutter.KEY_F, Clutter.KEY_6, Clutter.KEY_KP_6],
            [Clutter.KEY_g, Clutter.KEY_G, Clutter.KEY_7, Clutter.KEY_KP_7],
            [Clutter.KEY_h, Clutter.KEY_H, Clutter.KEY_8, Clutter.KEY_KP_8],
            [Clutter.KEY_i, Clutter.KEY_I, Clutter.KEY_9, Clutter.KEY_KP_9],
        ];
        for (let i = 0; i < keyMap.length; i += 1) {
            if (keyMap[i].includes(symbol)) {
                return i;
            }
        }
        return -1;
    }

    _getFocusableButtons() {
        const buttons = [];
        const pushIfFocusable = (actor) => {
            if (!actor || !actor.can_focus || !actor.visible) {
                return;
            }
            buttons.push(actor);
        };
        if (Array.isArray(this._currentAnswerButtons)) {
            for (const button of this._currentAnswerButtons) {
                pushIfFocusable(button);
            }
        }
        pushIfFocusable(this._nextButton);
        pushIfFocusable(this._primaryActionButton);
        pushIfFocusable(this._skipButton);
        return buttons;
    }

    _focusNextButton(forward) {
        const buttons = this._getFocusableButtons();
        if (buttons.length === 0) {
            return false;
        }
        const currentFocus = global.stage.get_key_focus();
        let index = buttons.indexOf(currentFocus);
        if (index === -1) {
            index = forward ? 0 : buttons.length - 1;
        } else {
            index = (index + (forward ? 1 : -1) + buttons.length) % buttons.length;
        }
        buttons[index].grab_key_focus();
        return true;
    }

    _handleQuizKeyPress(event) {
        let symbol;
        let state;
        if (typeof event === 'number') {
            symbol = event;
            state = arguments.length > 1 ? arguments[1] : 0;
        } else if (event?.get_key_symbol) {
            if (event?.type && typeof event.type === 'function') {
                if (event.type() !== Clutter.EventType.KEY_PRESS) {
                    return Clutter.EVENT_PROPAGATE;
                }
            } else if (event?.get_event_type && event.get_event_type() !== Clutter.EventType.KEY_PRESS) {
                return Clutter.EVENT_PROPAGATE;
            }
            symbol = event.get_key_symbol();
            state = event.get_state();
        } else {
            return Clutter.EVENT_PROPAGATE;
        }
        if (symbol === Clutter.KEY_Tab || symbol === Clutter.KEY_ISO_Left_Tab) {
            const forward = symbol !== Clutter.KEY_ISO_Left_Tab
                && !(state & Clutter.ModifierType.SHIFT_MASK);
            this._focusNextButton(forward);
            return Clutter.EVENT_STOP;
        }
        if (symbol === Clutter.KEY_Return || symbol === Clutter.KEY_KP_Enter) {
            if (this._primaryActionHandler) {
                this._primaryActionHandler();
                return Clutter.EVENT_STOP;
            }
            this._handleNextButton();
            return Clutter.EVENT_STOP;
        }
        const answerIndex = this._getAnswerHotkeyIndex(symbol);
        if (answerIndex >= 0) {
            const state = this._quizState;
            if (!state || state.revealed) {
                return Clutter.EVENT_STOP;
            }
            if (!this._currentAnswerButtons || this._currentAnswerButtons.length === 0) {
                return Clutter.EVENT_STOP;
            }
            if (answerIndex < this._currentAnswerButtons.length) {
                this._setSelectedAnswer(answerIndex);
            }
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_STOP;
    }

    _setQuestionImage(imagePath) {
        if (!this._quizImage) {
            return;
        }
        if (!imagePath) {
            this._quizImage.visible = false;
            this._quizImage.set_style(null);
            return;
        }
        const resolvedPath = GLib.path_is_absolute(imagePath)
            ? imagePath
            : GLib.build_filenamev([this.path, imagePath]);
        const uri = GLib.filename_to_uri(resolvedPath, null);
        this._quizImage.set_style(`background-image: url("${uri}");`);
        this._quizImage.visible = true;
    }

    _handleNextButton() {
        const state = this._quizState;
        if (!state) {
            return;
        }
        const current = state.questions[state.index];
        if (!state.revealed) {
            if (current.type === 'language-word-decode') {
                if (!this._isWordDecodeReady()) {
                    return;
                }
                this._submitAnswer(null);
                return;
            }
            if (state.selectedIndex === null || state.selectedIndex === undefined) {
                return;
            }
            this._submitAnswer(state.selectedIndex);
            return;
        }
        this._advanceQuestion();
    }

    _setSelectedAnswer(index) {
        const state = this._quizState;
        if (!state || !this._currentAnswerButtons || state.revealed) {
            return;
        }
        state.selectedIndex = index;
        this._currentAnswerButtons.forEach((button, buttonIndex) => {
            if (buttonIndex === index) {
                button.add_style_class_name('lock-screen-quiz-answer-selected');
            } else {
                button.remove_style_class_name('lock-screen-quiz-answer-selected');
            }
        });
        if (this._nextButton) {
            this._nextButton.reactive = true;
            this._nextButton.can_focus = true;
            this._nextButton.remove_style_class_name('lock-screen-quiz-answer-disabled');
        }
    }

    _submitAnswer(index) {
        const state = this._quizState;
        if (!state) {
            return;
        }
        const current = state.questions[state.index];
        const total = state.questions.length;
        const isLast = state.index + 1 >= total;

        state.revealed = true;
        if (current.type === 'language-word-decode') {
            const slots = state.wordDecode?.slots ?? [];
            slots.forEach((slot) => this._updateWordDecodeSlotState(slot));
            const isCorrect = slots.length > 0 && slots.every(
                (slot) => slot._currentTile && slot._currentTile._letterChar === slot._expectedLetter
            );
            this._recordAnswerResult(current.id, isCorrect);

            if (isCorrect) {
                state.correct += 1;
                if (this._quizExplanationLabel) {
                    this._quizExplanationLabel.set_text('');
                    this._quizExplanationLabel.visible = false;
                }
            } else {
                const explanationBase = current.explanation || 'Incorrect. Please try the next question.';
                const correctWord = current.foreignWord
                    ?? slots.map((slot) => slot._expectedLetter).join('');
                const explanation = correctWord
                    ? `${explanationBase} Correct word was: ${correctWord}.`
                    : explanationBase;
                if (this._quizExplanationLabel) {
                    this._quizExplanationLabel.set_text(explanation);
                    this._quizExplanationLabel.visible = true;
                }
            }

            if (state.wordDecode?.tiles) {
                for (const tile of state.wordDecode.tiles) {
                    tile.reactive = false;
                    tile.can_focus = false;
                }
            }
        } else {
            this._currentAnswerButtons.forEach((button, buttonIndex) => {
                if (buttonIndex === current.correctIndex) {
                    button.add_style_class_name('lock-screen-quiz-answer-correct');
                }
                if (buttonIndex === index && index !== current.correctIndex) {
                    button.add_style_class_name('lock-screen-quiz-answer-incorrect');
                }
            });

            const isCorrect = index === current.correctIndex;
            this._recordAnswerResult(current.id, isCorrect);

            if (isCorrect) {
                state.correct += 1;
                if (this._quizExplanationLabel) {
                    this._quizExplanationLabel.set_text('');
                    this._quizExplanationLabel.visible = false;
                }
            } else {
                const explanation = current.explanation || 'Incorrect. Please try the next question.';
                if (this._quizExplanationLabel) {
                    this._quizExplanationLabel.set_text(explanation);
                    this._quizExplanationLabel.visible = true;
                }
            }
        }

        if (this._nextButton) {
            this._nextButton.set_label(isLast ? 'Finish' : 'Next question');
            this._nextButton.reactive = true;
            this._nextButton.can_focus = true;
        }
    }

    _advanceQuestion() {
        const state = this._quizState;
        if (!state) {
            return;
        }
        const total = state.questions.length;
        state.index += 1;
        if (state.index >= total) {
            this._finishQuiz();
        } else {
            this._renderCurrentQuestion();
        }
    }

    _loadAnswerStats() {
        const raw = this._settings.get_string('quiz-answer-stats');
        try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                return {};
            }
            return parsed;
        } catch (error) {
            this._logger.warn(`Invalid quiz-answer-stats JSON: ${error}`);
            return {};
        }
    }

    _saveAnswerStats(stats) {
        try {
            this._settings.set_string('quiz-answer-stats', JSON.stringify(stats));
        } catch (error) {
            this._logger.warn(`Failed to save quiz-answer-stats: ${error}`);
        }
    }

    _resetAnswerStats() {
        this._saveAnswerStats({});
        if (this._quizState) {
            this._quizState.answerStats = {};
        }
    }

    _isQuestionAnsweredCorrectly(stats, id) {
        const entry = stats?.[id];
        return entry && typeof entry.correct === 'number' && entry.correct > 0;
    }

    _recordAnswerResult(id, isCorrect) {
        const state = this._quizState;
        const stats = state?.answerStats ?? this._loadAnswerStats();
        if (!stats[id] || typeof stats[id] !== 'object') {
            stats[id] = {correct: 0, incorrect: 0};
        }
        if (isCorrect) {
            stats[id].correct += 1;
        } else {
            stats[id].incorrect += 1;
        }
        if (state) {
            state.answerStats = stats;
        }
        this._saveAnswerStats(stats);
    }

    _handleLetterTileClick(tile) {
        const slots = this._quizState?.wordDecode?.slots ?? [];
        const emptySlot = slots.find((slot) => !slot._currentTile);
        if (!emptySlot) {
            return;
        }
        this._placeLetterTileInSlot(tile, emptySlot);
    }

    _getLetterTileFromDrag(source, actor) {
        if (source?._letterChar) {
            return source;
        }
        if (source?.letterTile?._letterChar) {
            return source.letterTile;
        }
        if (source?.actor?._letterChar) {
            return source.actor;
        }
        if (source?.source?._letterChar) {
            return source.source;
        }
        if (actor?.source?._letterChar) {
            return actor.source;
        }
        if (actor?._letterChar) {
            return actor;
        }
        if (this._draggingLetterTile?._letterChar) {
            return this._draggingLetterTile;
        }
        return null;
    }

    _clearWordDecodeSlotState(slot) {
        slot.remove_style_class_name('lock-screen-quiz-letter-slot-correct');
        slot.remove_style_class_name('lock-screen-quiz-letter-slot-incorrect');
    }

    _updateWordDecodeSlotState(slot) {
        this._clearWordDecodeSlotState(slot);
        if (!slot._currentTile) {
            return;
        }
        const isCorrect = slot._currentTile._letterChar === slot._expectedLetter;
        slot.add_style_class_name(
            isCorrect ? 'lock-screen-quiz-letter-slot-correct' : 'lock-screen-quiz-letter-slot-incorrect'
        );
    }

    _ensureLetterTileVisible(tile) {
        if (!tile) {
            return;
        }
        tile.opacity = 255;
        tile.visible = true;
        tile.set_scale?.(1, 1);
        tile.set_translation?.(0, 0, 0);
        tile.set_pivot_point?.(0, 0);
        tile.set_position?.(0, 0);
        tile.remove_all_transitions?.();
        tile.queue_relayout?.();
        tile.queue_redraw?.();
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            tile.opacity = 255;
            tile.visible = true;
            tile.set_scale?.(1, 1);
            tile.set_translation?.(0, 0, 0);
            tile.set_pivot_point?.(0, 0);
            tile.set_position?.(0, 0);
            tile.remove_all_transitions?.();
            tile.queue_relayout?.();
            tile.queue_redraw?.();
            return GLib.SOURCE_REMOVE;
        });
    }

    _placeLetterTileInSlot(tile, slot) {
        const state = this._quizState;
        if (!state?.wordDecode || state.revealed) {
            return;
        }

        const pool = state.wordDecode.pool;
        if (tile._currentSlot && tile._currentSlot !== slot) {
            tile._currentSlot.remove_child(tile);
            tile._currentSlot._currentTile = null;
            this._clearWordDecodeSlotState(tile._currentSlot);
            tile._currentSlot = null;
        }

        if (slot._currentTile && slot._currentTile !== tile) {
            const existing = slot._currentTile;
            slot.remove_child(existing);
            existing._currentSlot = null;
            this._clearWordDecodeSlotState(slot);
            if (pool && existing.get_parent() !== pool) {
                pool.add_child(existing);
            }
            existing.remove_style_class_name('lock-screen-quiz-letter-tile-in-slot');
        }

        if (tile.get_parent()) {
            tile.get_parent().remove_child(tile);
        }
        slot.add_child(tile);
        slot._currentTile = tile;
        tile._currentSlot = slot;
        this._ensureLetterTileVisible(tile);
        tile.add_style_class_name('lock-screen-quiz-letter-tile-in-slot');
        this._updateWordDecodeSubmitState();
    }

    _returnLetterTileToPool(tile) {
        const state = this._quizState;
        if (!state?.wordDecode || state.revealed) {
            return;
        }
        const pool = state.wordDecode.pool;
        if (!pool) {
            return;
        }

        if (tile._currentSlot) {
            tile._currentSlot.remove_child(tile);
            tile._currentSlot._currentTile = null;
            this._clearWordDecodeSlotState(tile._currentSlot);
            tile._currentSlot = null;
        } else if (tile.get_parent() === pool) {
            return;
        } else if (tile.get_parent()) {
            tile.get_parent().remove_child(tile);
        }

        pool.add_child(tile);
        this._ensureLetterTileVisible(tile);
        tile.remove_style_class_name('lock-screen-quiz-letter-tile-in-slot');
        this._updateWordDecodeSubmitState();
    }

    _updateWordDecodeSubmitState() {
        const state = this._quizState;
        const slots = state?.wordDecode?.slots ?? [];
        if (!this._nextButton) {
            return;
        }
        const allFilled = slots.length > 0 && slots.every((slot) => slot._currentTile);
        const enabled = allFilled && !state?.revealed;
        this._nextButton.reactive = enabled;
        this._nextButton.can_focus = enabled;
        if (enabled) {
            this._nextButton.remove_style_class_name('lock-screen-quiz-answer-disabled');
        } else {
            this._nextButton.add_style_class_name('lock-screen-quiz-answer-disabled');
        }
    }

    _isWordDecodeReady() {
        const slots = this._quizState?.wordDecode?.slots ?? [];
        return slots.length > 0 && slots.every((slot) => slot._currentTile);
    }

    _configureMultilineLabel(label) {
        if (!label?.clutter_text) {
            return;
        }
        label.clutter_text.line_wrap = true;
        label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    }

    _createResultIcon(passed) {
        const iconName = passed
            ? 'trophy_24dp_E3E3E3_FILL0_wght100_GRAD0_opsz24.svg'
            : 'cancel_24dp_E74C3C_FILL0_wght100_GRAD0_opsz24.svg';
        return new St.Icon({
            gicon: Gio.icon_new_for_string(`${this.path}/icons/${iconName}`),
            style_class: 'lock-screen-quiz-result-icon',
            icon_size: 96,
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
    }

    _showQuizResult({ state, percent, passed, buttonLabel, onClick }) {
        this._quizProgressLabel.set_text('Session complete');
        this._quizQuestionLabel.set_text(passed ? 'Congratulations!' : 'Try again.');
        this._setQuestionImage('');
        this._quizStatusLabel.set_text(`Score ${percent}% (${state.correct}/${state.questions.length}).`);
        this._currentAnswerButtons = [];
        this._nextButton = null;
        this._primaryActionButton = null;
        this._primaryActionHandler = null;

        for (const child of this._quizAnswersBox.get_children()) {
            child.destroy();
        }

        const grid = this._quizAnswersBox.layout_manager;
        const resultIcon = this._createResultIcon(passed);
        grid.attach(resultIcon, 0, 0, 2, 1);

        const actionButton = new St.Button({
            label: buttonLabel,
            style_class: 'lock-screen-quiz-answer',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            reactive: true,
            can_focus: true,
            track_hover: true,
        });
        actionButton.connect('clicked', () => {
            onClick();
            return Clutter.EVENT_STOP;
        });
        grid.attach(actionButton, 0, 1, 2, 1);
        this._primaryActionButton = actionButton;
        this._primaryActionHandler = onClick;
    }

    _finishQuiz() {
        const state = this._quizState;
        if (!state) {
            return;
        }
        const total = state.questions.length;
        const percent = Math.round((state.correct / total) * 100);
        const passPercent = this._settings.get_int('quiz-pass-percent');

        if (percent >= passPercent) {
            this._showQuizSummary({ state, percent });
            return;
        }

        this._showQuizResult({
            state,
            percent,
            passed: false,
            buttonLabel: 'Retry Quiz',
            onClick: () => this._startQuiz({ testing: state.testing }),
        });
    }

    _showQuizSummary({ state, percent }) {
        this._showQuizResult({
            state,
            percent,
            passed: true,
            buttonLabel: state.testing ? 'Close' : 'Continue',
            onClick: () => {
                this._skipQuiz(state.testing);
            },
        });
    }

    _skipQuiz(testing) {
        if (!testing) {
            this._settings.set_int64('last-quiz-finished-ts', Math.floor(Date.now() / 1000));
        }
        this._hideQuizOverlay();
    }

    _showNoQuestions(testing) {
        this._quizProgressLabel.set_text('No questions available');
        this._quizQuestionLabel.set_text('Please add questions.json or <lang>.questions.json content.');
        this._quizStatusLabel.set_text('');

        for (const child of this._quizAnswersBox.get_children()) {
            child.destroy();
        }

        const closeButton = new St.Button({
            label: 'Close',
            style_class: 'lock-screen-quiz-answer',
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
            reactive: true,
            can_focus: true,
            track_hover: true,
        });
        closeButton.connect('clicked', () => {
            this._skipQuiz(testing);
            return Clutter.EVENT_STOP;
        });
        this._quizAnswersBox.add_child(closeButton);
    }
}
