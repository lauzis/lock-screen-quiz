import St from 'gi://St';
import Clutter from 'gi://Clutter';

export function createExplanationAndNext({ owner, grid, explanationRow }) {
    const explanationLabel = new St.Label({
        text: '',
        style_class: 'lock-screen-quiz-explanation',
        x_align: Clutter.ActorAlign.CENTER,
        x_expand: true,
    });
    owner._configureMultilineLabel(explanationLabel);
    explanationLabel.visible = false;
    grid.attach(explanationLabel, 0, explanationRow, 2, 1);
    owner._quizExplanationLabel = explanationLabel;

    const nextRow = explanationRow + 1;
    const nextButton = new St.Button({
        label: 'Submit answer',
        style_class: 'lock-screen-quiz-answer lock-screen-quiz-answer-disabled lock-screen-quiz-next-button',
        x_align: Clutter.ActorAlign.CENTER,
        x_expand: true,
        reactive: false,
        can_focus: false,
        track_hover: true,
    });
    nextButton.connect('clicked', () => {
        owner._handleNextButton();
        return Clutter.EVENT_STOP;
    });
    grid.attach(nextButton, 0, nextRow, 2, 1);
    owner._nextButton = nextButton;

    return { explanationLabel, nextButton };
}
