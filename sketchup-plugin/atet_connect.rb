# encoding: UTF-8
# Atet Connect - loader. Copy this file and the atet_connect folder into
# SketchUp's Plugins folder (the installer does this automatically).
require 'sketchup.rb'
require 'extensions.rb'

module AtetDesign
  module AtetConnect
    unless file_loaded?(__FILE__)
      ext = SketchupExtension.new('Atet Connect', 'atet_connect/main')
      ext.description = 'Relie Claude à SketchUp pour concevoir les meubles (Atet Design).'
      ext.version     = '0.1.0'
      ext.creator     = 'Rayan AI Solutions'
      Sketchup.register_extension(ext, true)
      file_loaded(__FILE__)
    end
  end
end
