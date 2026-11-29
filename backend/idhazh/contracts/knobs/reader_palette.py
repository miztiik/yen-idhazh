"""Which curated classification colors and OKLCH ramp parameters may reading cards draw with?"""

from __future__ import annotations

from typing import Annotated, Final, Self

from pydantic import Field, model_validator

from idhazh.contracts.base import Model

ReaderColor = Annotated[str, Field(pattern=r"^#[0-9a-f]{6}$")]
RampCount = Annotated[int, Field(strict=True, ge=6, le=24)]
HueStart = Annotated[float, Field(strict=True, ge=0.0, lt=360.0, allow_inf_nan=False)]
HueStep = Annotated[float, Field(strict=True, gt=0.0, lt=360.0, allow_inf_nan=False)]
Lightness = Annotated[float, Field(strict=True, gt=0.0, lt=1.0, allow_inf_nan=False)]
Chroma = Annotated[float, Field(strict=True, ge=0.0, le=0.25, allow_inf_nan=False)]
TextContrast = Annotated[float, Field(strict=True, ge=4.5, le=12.0, allow_inf_nan=False)]
SurfaceContrast = Annotated[float, Field(strict=True, ge=1.0, le=5.0, allow_inf_nan=False)]

LIGHT_CONFIDENCE_COLORS: Final[frozenset[str]] = frozenset({"#1a7f4b", "#8a6300", "#b4331f"})
DARK_CONFIDENCE_COLORS: Final[frozenset[str]] = frozenset({"#4bbd84", "#d6a743", "#f0836c"})


class PillTone(Model):
    """Background, ink, and border hexes for one classification pill role."""

    bg: ReaderColor
    text: ReaderColor
    border: ReaderColor

    @model_validator(mode="after")
    def _ink_differs_from_ground(self) -> Self:
        if self.bg == self.text:
            raise ValueError("pill tone bg and text must differ")
        return self


class StancePair(Model):
    """Contrasting tones for the two opposing poles of one stance axis."""

    a: PillTone
    b: PillTone

    @model_validator(mode="after")
    def _poles_contrast(self) -> Self:
        if self.a.bg == self.b.bg or self.a.text == self.b.text:
            raise ValueError("opposing stance poles must use distinct bg and text colors")
        return self


class SentimentPalette(Model):
    """Outcome polarity roles on light reading cards."""

    positive: PillTone = Field(
        default_factory=lambda: PillTone(bg="#dff5ea", text="#0f5c3a", border="#9ed9bc")
    )
    negative: PillTone = Field(
        default_factory=lambda: PillTone(bg="#fde4e8", text="#981b35", border="#f2b2be")
    )
    neutral: PillTone = Field(
        default_factory=lambda: PillTone(bg="#eef1f6", text="#445064", border="#cfd6e3")
    )

    @model_validator(mode="after")
    def _roles_are_distinct(self) -> Self:
        tones = (self.positive, self.negative, self.neutral)
        if len({tone.bg for tone in tones}) != 3 or len({tone.text for tone in tones}) != 3:
            raise ValueError("sentiment roles must use distinct bg and text colors")
        return self


class DarkSentimentPalette(SentimentPalette):
    """Outcome polarity roles on dark reading cards."""

    positive: PillTone = Field(
        default_factory=lambda: PillTone(bg="#153028", text="#6ee7b7", border="#235c47")
    )
    negative: PillTone = Field(
        default_factory=lambda: PillTone(bg="#361c22", text="#fda4af", border="#6e2e3b")
    )
    neutral: PillTone = Field(
        default_factory=lambda: PillTone(bg="#202736", text="#b8c4d8", border="#343f54")
    )


class OklchRampConfig(Model):
    """Perceptual OKLCH parameters used at build time to generate a categorical ramp."""

    count: RampCount = 8
    hue_start_deg: HueStart = 240.0
    hue_step_deg: HueStep = 45.0
    bg_lightness: Lightness = 0.94
    bg_chroma: Chroma = 0.026
    text_lightness: Lightness = 0.36
    text_chroma: Chroma = 0.072
    min_text_contrast: TextContrast = 4.5
    min_surface_contrast: SurfaceContrast = 1.15

    @model_validator(mode="after")
    def _ink_and_ground_lightness_differ(self) -> Self:
        if self.bg_lightness == self.text_lightness:
            raise ValueError("bg_lightness and text_lightness must differ")
        return self


def _default_light_stance_pairs() -> list[StancePair]:
    return [
        StancePair(
            a=PillTone(bg="#f8ecd4", text="#6e4b08", border="#e2c88d"),
            b=PillTone(bg="#dfeffd", text="#0f4c81", border="#a3cdf5"),
        ),
        StancePair(
            a=PillTone(bg="#fae6dc", text="#8c3214", border="#ebbca6"),
            b=PillTone(bg="#daf4f1", text="#0c5a5a", border="#9ad9d2"),
        ),
        StancePair(
            a=PillTone(bg="#f1e4fa", text="#5e247a", border="#d5b3eb"),
            b=PillTone(bg="#e3ebfc", text="#1f3f8f", border="#b0c5f5"),
        ),
        StancePair(
            a=PillTone(bg="#fbead8", text="#853d09", border="#ecc298"),
            b=PillTone(bg="#dcf2fa", text="#0b5470", border="#9dd4ea"),
        ),
        StancePair(
            a=PillTone(bg="#eae8fc", text="#3d2f99", border="#c2bdf5"),
            b=PillTone(bg="#fae4f0", text="#871f58", border="#ebb5d3"),
        ),
    ]


def _default_dark_stance_pairs() -> list[StancePair]:
    return [
        StancePair(
            a=PillTone(bg="#332917", text="#f0c674", border="#664f25"),
            b=PillTone(bg="#162c42", text="#7cc4fa", border="#27537d"),
        ),
        StancePair(
            a=PillTone(bg="#38211b", text="#f7a482", border="#6e3c2e"),
            b=PillTone(bg="#133036", text="#5eead4", border="#225c66"),
        ),
        StancePair(
            a=PillTone(bg="#311f3b", text="#dfa8fa", border="#5d3873"),
            b=PillTone(bg="#1b2747", text="#93b4ff", border="#334b8a"),
        ),
        StancePair(
            a=PillTone(bg="#382414", text="#f5b06e", border="#6b4322"),
            b=PillTone(bg="#132e3d", text="#67d4f2", border="#225875"),
        ),
        StancePair(
            a=PillTone(bg="#262247", text="#b8b0ff", border="#49418a"),
            b=PillTone(bg="#381e30", text="#f49ac8", border="#6e365c"),
        ),
    ]


class ReaderPaletteTheme(Model):
    """Light reading-card palette: curated classifiers plus OKLCH label and source ramps."""

    sentiment: SentimentPalette = Field(default_factory=SentimentPalette)
    stance_pairs: list[StancePair] = Field(
        default_factory=_default_light_stance_pairs,
        min_length=5,
        max_length=12,
    )
    label_ramp: OklchRampConfig = Field(
        default_factory=lambda: OklchRampConfig(
            count=8,
            hue_start_deg=240.0,
            hue_step_deg=45.0,
            bg_lightness=0.94,
            bg_chroma=0.026,
            text_lightness=0.36,
            text_chroma=0.072,
            min_text_contrast=4.5,
            min_surface_contrast=1.15,
        )
    )
    source_ramp: OklchRampConfig = Field(
        default_factory=lambda: OklchRampConfig(
            count=12,
            hue_start_deg=250.0,
            hue_step_deg=30.0,
            bg_lightness=0.85,
            bg_chroma=0.068,
            text_lightness=0.28,
            text_chroma=0.08,
            min_text_contrast=4.5,
            min_surface_contrast=1.55,
        )
    )

    @model_validator(mode="after")
    def _stance_poles_are_distinct(self) -> Self:
        texts = [tone.text for pair in self.stance_pairs for tone in (pair.a, pair.b)]
        if len(set(texts)) != len(texts):
            raise ValueError("stance_pairs must assign distinct text colors to each pole")
        return self


class DarkReaderPaletteTheme(ReaderPaletteTheme):
    """Dark reading-card palette: designed separately for dark card surfaces."""

    sentiment: SentimentPalette = Field(default_factory=DarkSentimentPalette)
    stance_pairs: list[StancePair] = Field(
        default_factory=_default_dark_stance_pairs,
        min_length=5,
        max_length=12,
    )
    label_ramp: OklchRampConfig = Field(
        default_factory=lambda: OklchRampConfig(
            count=8,
            hue_start_deg=240.0,
            hue_step_deg=45.0,
            bg_lightness=0.27,
            bg_chroma=0.036,
            text_lightness=0.83,
            text_chroma=0.062,
            min_text_contrast=4.5,
            min_surface_contrast=1.18,
        )
    )
    source_ramp: OklchRampConfig = Field(
        default_factory=lambda: OklchRampConfig(
            count=12,
            hue_start_deg=250.0,
            hue_step_deg=30.0,
            bg_lightness=0.34,
            bg_chroma=0.065,
            text_lightness=0.89,
            text_chroma=0.045,
            min_text_contrast=4.5,
            min_surface_contrast=1.55,
        )
    )


def _curated_hexes(theme: ReaderPaletteTheme) -> set[str]:
    tones = [
        theme.sentiment.positive,
        theme.sentiment.negative,
        theme.sentiment.neutral,
        *(tone for pair in theme.stance_pairs for tone in (pair.a, pair.b)),
    ]
    return {value for tone in tones for value in (tone.bg, tone.text, tone.border)}


class ReaderPaletteConfig(Model):
    """Theme-specific reader pill, label, and source-mark color configuration."""

    light: ReaderPaletteTheme = Field(default_factory=ReaderPaletteTheme)
    dark: DarkReaderPaletteTheme = Field(default_factory=DarkReaderPaletteTheme)

    @model_validator(mode="after")
    def _separate_from_confidence_and_themed(self) -> Self:
        if _curated_hexes(self.light) & LIGHT_CONFIDENCE_COLORS:
            raise ValueError("reader_palette.light must not reuse confidence ramp colors")
        if _curated_hexes(self.dark) & DARK_CONFIDENCE_COLORS:
            raise ValueError("reader_palette.dark must not reuse confidence ramp colors")
        if self.light.sentiment.positive.bg == self.dark.sentiment.positive.bg:
            raise ValueError("reader_palette.light and dark must define distinct theme grounds")
        if len(self.light.stance_pairs) != len(self.dark.stance_pairs):
            raise ValueError("reader_palette.light and dark must declare equal stance_pairs counts")
        if self.light.label_ramp.count != self.dark.label_ramp.count:
            raise ValueError("reader_palette.light and dark must declare equal label_ramp counts")
        if self.light.source_ramp.count != self.dark.source_ramp.count:
            raise ValueError("reader_palette.light and dark must declare equal source_ramp counts")
        return self
