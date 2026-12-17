package io.github.thegomtor.unifiedplayer;

/**
 * The activity Android actually runs. All its code is in MainActivity; this class only exists so that
 * ".MainActivity" can be an activity-alias in the manifest: the default (Sunset) home-screen icon keeps its old component
 * name, so home-screen shortcuts made before icon colours existed keep working. The other icon colours are aliases
 * ".Icon_<colour>" (AppIconPlugin). Explicit intents must name AppActivity, since the ".MainActivity" alias can be off.
 */
public class AppActivity extends MainActivity {}
