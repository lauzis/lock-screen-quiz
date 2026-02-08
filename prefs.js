import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop?version=4.0';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {Logger} from './lib/logger.js';

const LOCK_INTERVALS = [
    { label: 'Never', value: 0 },
    { label: '15 minutes', value: 15 },
    { label: '30 minutes', value: 30 },
    { label: '1 hour', value: 60 },
    { label: '2 hours', value: 120 },
    { label: '4 hours', value: 240 },
    { label: '6 hours', value: 360 },
    { label: '8 hours', value: 480 },
];

const SECONDARY_MONITOR_MODES = [
    { label: 'Primary only', value: 'primary-only' },
    { label: 'Mirror quiz', value: 'mirror' },
];

const QUESTIONS_DIR = 'data';

const _normalizeLocale = (locale) => {
    if (!locale) {
        return '';
    }
    return locale.split('.')[0].split('@')[0];
};

const _getSystemLocale = () => {
    const languages = GLib.get_language_names();
    if (!languages || languages.length === 0) {
        return 'C';
    }
    return _normalizeLocale(languages[0]);
};

const _getLocaleLabel = (locale) => {
    if (!locale) {
        return '';
    }
    return GnomeDesktop.get_language_from_locale(locale, null) || locale;
};

const _getQuestionLocales = (extensionPath, logger) => {
    const locales = new Set();
    try {
        const base = Gio.File.new_for_path(GLib.build_filenamev([extensionPath, QUESTIONS_DIR]));
        const enumerator = base.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = enumerator.next_file(null)) !== null) {
            if (info.get_file_type() !== Gio.FileType.REGULAR) {
                continue;
            }
            const name = info.get_name();
            if (!name || !name.endsWith('.questions.json')) {
                continue;
            }
            if (name === 'questions.json') {
                continue;
            }
            const locale = name.replace(/\.questions\.json$/, '');
            if (locale) {
                locales.add(locale);
            }
        }
        enumerator.close(null);
    } catch (error) {
        logger.warn(`Failed to enumerate quiz locales: ${error}`);
    }
    return Array.from(locales).sort((a, b) => a.localeCompare(b));
};

const _buildLanguageOptions = (extensionPath, logger) => {
    const systemLocale = _getSystemLocale();
    const systemLocaleLabel = _getLocaleLabel(systemLocale);
    const options = [
        { label: `System default (${systemLocaleLabel || systemLocale})`, value: '' },
    ];
    const locales = _getQuestionLocales(extensionPath, logger);
    for (const locale of locales) {
        const label = _getLocaleLabel(locale);
        options.push({ label: label || locale, value: locale });
    }
    return { options, systemLocale };
};

export default class QuizLockScreenPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const logger = new Logger('lock-screen-quiz');

        const page = new Adw.PreferencesPage({
            title: 'Lock Screen Quiz',
        });

        const behaviorGroup = new Adw.PreferencesGroup({
            title: 'Behavior',
            description: 'Control when the quiz lock is enforced.',
        });

        const allowSkipRow = new Adw.SwitchRow({
            title: 'Allow Skip Quiz',
            subtitle: 'If enabled, the quiz can be bypassed.',
        });
        settings.bind('allow-skip-quiz', allowSkipRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        const testingRow = new Adw.SwitchRow({
            title: 'Testing Mode',
            subtitle: 'Show a test indicator in the top panel.',
        });
        settings.bind('testing-enabled', testingRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        const intervalModel = new Gtk.StringList();
        for (const item of LOCK_INTERVALS) {
            intervalModel.append(item.label);
        }

        const intervalRow = new Adw.ComboRow({
            title: 'Lock Interval',
            subtitle: 'How often the quiz lock activates.',
            model: intervalModel,
        });

        const currentValue = settings.get_int('lock-interval-minutes');
        const currentIndex = Math.max(0, LOCK_INTERVALS.findIndex((item) => item.value === currentValue));
        intervalRow.set_selected(currentIndex === -1 ? 0 : currentIndex);

        intervalRow.connect('notify::selected', () => {
            const selectedIndex = intervalRow.get_selected();
            const selected = LOCK_INTERVALS[selectedIndex] || LOCK_INTERVALS[0];
            settings.set_int('lock-interval-minutes', selected.value);
            logger.debug(`Lock interval set to ${selected.value} minutes`);
        });

        const secondaryModeModel = new Gtk.StringList();
        for (const item of SECONDARY_MONITOR_MODES) {
            secondaryModeModel.append(item.label);
        }

        const secondaryModeRow = new Adw.ComboRow({
            title: 'Secondary Monitors',
            subtitle: 'Choose how the quiz appears on additional displays.',
            model: secondaryModeModel,
        });

        const currentSecondaryMode = settings.get_string('secondary-monitor-mode');
        const secondaryModeIndex = Math.max(0, SECONDARY_MONITOR_MODES.findIndex((item) => item.value === currentSecondaryMode));
        secondaryModeRow.set_selected(secondaryModeIndex === -1 ? 0 : secondaryModeIndex);

        secondaryModeRow.connect('notify::selected', () => {
            const selectedIndex = secondaryModeRow.get_selected();
            const selected = SECONDARY_MONITOR_MODES[selectedIndex] || SECONDARY_MONITOR_MODES[0];
            settings.set_string('secondary-monitor-mode', selected.value);
            logger.debug(`Secondary monitor mode set to ${selected.value}`);
        });

        behaviorGroup.add(allowSkipRow);
        behaviorGroup.add(testingRow);
        behaviorGroup.add(intervalRow);
        behaviorGroup.add(secondaryModeRow);

        const quizGroup = new Adw.PreferencesGroup({
            title: 'Quiz',
            description: 'Configure quiz difficulty and pass criteria.',
        });

        const questionCountRow = new Adw.SpinRow({
            title: 'Question Count',
            subtitle: 'How many questions are asked per quiz.',
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 50,
                step_increment: 1,
                page_increment: 5,
                value: settings.get_int('quiz-question-count'),
            }),
        });
        settings.bind('quiz-question-count', questionCountRow, 'value', Gio.SettingsBindFlags.DEFAULT);

        const passPercentRow = new Adw.SpinRow({
            title: 'Pass Percent',
            subtitle: 'Percentage required to pass.',
            adjustment: new Gtk.Adjustment({
                lower: 1,
                upper: 100,
                step_increment: 1,
                page_increment: 10,
                value: settings.get_int('quiz-pass-percent'),
            }),
        });
        settings.bind('quiz-pass-percent', passPercentRow, 'value', Gio.SettingsBindFlags.DEFAULT);

        const currentLanguage = settings.get_string('preferred-language');
        const { options: languageOptions, systemLocale } = _buildLanguageOptions(this.path, logger);
        if (currentLanguage && !languageOptions.some((item) => item.value === currentLanguage)) {
            const label = _getLocaleLabel(currentLanguage) || currentLanguage;
            languageOptions.push({ label: `${label} (custom)`, value: currentLanguage });
        }
        const languageModel = new Gtk.StringList();
        for (const option of languageOptions) {
            languageModel.append(option.label);
        }

        const languageRow = new Adw.ComboRow({
            title: 'Preferred Language',
            subtitle: 'Language used for quiz content.',
            model: languageModel,
        });

        let languageIndex = languageOptions.findIndex((item) => item.value === currentLanguage);
        if (languageIndex === -1) {
            languageIndex = 0;
            if (currentLanguage) {
                logger.debug(`Unknown preferred language ${currentLanguage}; defaulting to system ${systemLocale}`);
            }
        }
        languageRow.set_selected(languageIndex);

        languageRow.connect('notify::selected', () => {
            const selectedIndex = languageRow.get_selected();
            const selected = languageOptions[selectedIndex] || languageOptions[0];
            settings.set_string('preferred-language', selected.value);
            logger.debug(`Preferred language set to ${selected.value || systemLocale}`);
        });

        quizGroup.add(questionCountRow);
        quizGroup.add(passPercentRow);
        quizGroup.add(languageRow);

        page.add(behaviorGroup);
        page.add(quizGroup);
        window.add(page);
    }
}
