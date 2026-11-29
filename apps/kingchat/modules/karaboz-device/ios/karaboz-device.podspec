Pod::Spec.new do |s|
  s.name           = 'karaboz-device'
  s.version        = '1.0.0'
  s.summary        = 'Native memory and thermal telemetry for Karaboz AI'
  s.description    = 'Local Expo module exposing device memory pressure and thermal state.'
  s.license        = { :type => 'MIT' }
  s.author         = 'Guftin'
  s.homepage       = 'https://github.com/guftinofficle-arch/Guftin-'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/guftinofficle-arch/Guftin-.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = "**/*.{h,m,mm,swift}"
end
