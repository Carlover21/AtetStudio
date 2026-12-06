# encoding: UTF-8
# Atet Connect - SketchUp side.
# Opens a small local server (127.0.0.1 only) that receives one JSON command
# per line from the Atet Connect connector and answers with one JSON line.
# All geometry is computed by the connector; this plugin only draws it.
# Every change is one undo step (Ctrl+Z).
require 'socket'
require 'json'

module AtetDesign
  module AtetConnect
    VERSION      = '0.1.0'.freeze
    DEFAULT_PORT = 9876
    ATTR         = 'atet'.freeze

    def self.port
      (ENV['ATET_CONNECT_PORT'] || DEFAULT_PORT).to_i
    end

    def self.running?
      !@server.nil?
    end

    # ---------- server ----------

    def self.start
      return if @server
      @clients = {}
      @server  = TCPServer.new('127.0.0.1', port)
      @timer   = UI.start_timer(0.1, true) { poll }
      puts "[Atet Connect] en écoute sur 127.0.0.1:#{port}"
    rescue StandardError => e
      @server = nil
      UI.messagebox("Atet Connect : impossible d'ouvrir le port #{port}.\n#{e.message}")
    end

    def self.stop
      UI.stop_timer(@timer) if @timer
      @timer = nil
      (@clients || {}).each_key { |s| s.close rescue nil }
      @clients = {}
      @server.close if @server
      @server = nil
      puts '[Atet Connect] arrêté'
    end

    def self.poll
      return unless @server
      loop do
        begin
          sock = @server.accept_nonblock
          @clients[sock] = String.new
        rescue IO::WaitReadable, Errno::EINTR
          break
        end
      end
      @clients.keys.each { |sock| service(sock) }
    rescue StandardError => e
      puts "[Atet Connect] erreur : #{e.message}"
    end

    def self.service(sock)
      buf = @clients[sock]
      buf << sock.read_nonblock(65_536)
      while (idx = buf.index("\n"))
        line = buf.slice!(0..idx).strip
        next if line.empty?
        sock.write(JSON.generate(dispatch(line)) + "\n")
      end
    rescue IO::WaitReadable
      # nothing to read yet
    rescue EOFError, IOError, SystemCallError
      sock.close rescue nil
      @clients.delete(sock)
    end

    def self.dispatch(line)
      req    = JSON.parse(line.dup.force_encoding('UTF-8'))
      params = req['params'] || {}
      result =
        case req['command']
        when 'ping'           then ping
        when 'list_cabinets'  then list_cabinets
        when 'create_cabinet' then create_cabinet(params)
        when 'delete_cabinet' then delete_cabinet(params)
        when 'create_room'    then create_room(params)
        when 'render_views'   then render_views(params)
        when 'export'         then export_model(params)
        else raise ArgumentError, "commande inconnue : #{req['command']}"
        end
      { 'id' => req['id'], 'ok' => true, 'result' => result }
    rescue StandardError => e
      { 'id' => (req && req['id']), 'ok' => false, 'error' => e.message }
    end

    # ---------- commands ----------

    def self.ping
      m = Sketchup.active_model
      { 'plugin' => VERSION, 'sketchup' => Sketchup.version,
        'model' => m.title, 'path' => m.path, 'is_pro' => Sketchup.is_pro? }
    end

    def self.atet_groups
      Sketchup.active_model.entities.grep(Sketchup::Group).select { |g| g.get_attribute(ATTR, 'spec') }
    end

    def self.list_cabinets
      atet_groups.map do |g|
        spec = (JSON.parse(g.get_attribute(ATTR, 'spec')) rescue {})
        { 'name' => g.name, 'persistent_id' => g.persistent_id, 'spec' => spec,
          'origin_mm' => g.transformation.origin.to_a.map { |v| v.to_mm.round(1) } }
      end
    end

    def self.create_cabinet(p)
      model = Sketchup.active_model
      parts = p['parts']
      raise ArgumentError, 'liste de pièces manquante' unless parts.is_a?(Array) && !parts.empty?
      name = (p['name'] || 'Meuble').to_s
      pos  = p['position'] || {}
      cab  = nil
      model.start_operation("Atet : #{name}", true)
      begin
        cab = model.active_entities.add_group
        cab.name = name
        parts.each { |part| add_part(cab.entities, part, model) }
        vec = Geom::Vector3d.new(pos['x'].to_f.mm, pos['y'].to_f.mm, pos['z'].to_f.mm)
        # rot (degrees about the vertical axis through the front-left-bottom corner) turns a cabinet to face its wall
        rot = Geom::Transformation.rotation(ORIGIN, Z_AXIS, pos['rot'].to_f.degrees)
        cab.transform!(Geom::Transformation.translation(vec) * rot)
        cab.set_attribute(ATTR, 'spec', JSON.generate(p['spec'] || {}))
        cab.set_attribute(ATTR, 'version', VERSION)
        model.commit_operation
      rescue StandardError
        model.abort_operation
        raise
      end
      { 'name' => cab.name, 'persistent_id' => cab.persistent_id, 'parts' => parts.size }
    end

    def self.add_part(ents, part, model)
      x, y, z    = %w[x y z].map { |k| part[k].to_f }
      dx, dy, dz = %w[dx dy dz].map { |k| part[k].to_f }
      raise ArgumentError, "dimensions invalides : #{part['name']}" if dx <= 0 || dy <= 0 || dz <= 0
      g = ents.add_group
      g.name = part['name'].to_s
      pts = [[x, y, z], [x + dx, y, z], [x + dx, y + dy, z], [x, y + dy, z]]
            .map { |a| Geom::Point3d.new(a[0].mm, a[1].mm, a[2].mm) }
      face = g.entities.add_face(pts)
      face.reverse! if face.normal.z < 0
      face.pushpull(dz.mm)
      tag = part['tag'].to_s
      g.layer = model.layers.add(tag) unless tag.empty?
      if part['color'].is_a?(Array)
        rgb = part['color'].map(&:to_i)
        mname = "Atet #{rgb.join('-')}#{part['alpha'] ? "-#{part['alpha']}" : ''}"
        mat = model.materials[mname] || model.materials.add(mname)
        mat.color = Sketchup::Color.new(*rgb)
        mat.alpha = part['alpha'].to_f if part['alpha']
        g.material = mat
      end
      g.set_attribute(ATTR, 'role', part['role'].to_s)
      g.set_attribute(ATTR, 'cut', JSON.generate(part['cut'] || {}))
      g
    end

    # The existing room from the relevé: one group of wall pieces, windows and network points.
    # A room with the same name is replaced, and the whole drawing is a single undo step.
    def self.create_room(p)
      model = Sketchup.active_model
      parts = p['parts']
      raise ArgumentError, 'liste de pièces manquante' unless parts.is_a?(Array) && !parts.empty?
      name = (p['name'] || 'Relevé').to_s
      room = nil
      model.start_operation("Atet : relevé #{name}", true)
      begin
        model.entities.grep(Sketchup::Group)
             .select { |g| g.get_attribute(ATTR, 'room') && g.name == name }.each(&:erase!)
        room = model.active_entities.add_group
        room.name = name
        parts.each { |part| add_part(room.entities, part, model) }
        room.set_attribute(ATTR, 'room', JSON.generate(p['room'] || {}))
        room.set_attribute(ATTR, 'version', VERSION)
        model.commit_operation
      rescue StandardError
        model.abort_operation
        raise
      end
      model.active_view.zoom_extents rescue nil
      { 'name' => room.name, 'persistent_id' => room.persistent_id, 'parts' => parts.size }
    end

    def self.material_for(model, name, rgb)
      mat = model.materials[name] || model.materials.add(name)
      mat.color = Sketchup::Color.new(*rgb.map(&:to_i))
      mat
    end

    # Étape 4: dress the cabinets with the chosen finishes, add one scene per view and save each view as a PNG
    # for the AI render. Fronts (doors, drawers, plinths) take `fronts`, carcass panels take `body`.
    def self.render_views(p)
      model  = Sketchup.active_model
      folder = p['folder'].to_s
      raise ArgumentError, 'dossier manquant' if folder.empty?
      Dir.mkdir(folder) unless File.directory?(folder)
      fin    = p['finishes'] || {}
      front_roles = %w[door drawer drawer_front plinth front]
      files = []
      model.start_operation('Atet : rendu', true)
      begin
        fronts = material_for(model, 'Atet façades', fin['fronts'] || [205, 195, 180])
        body   = material_for(model, 'Atet caissons', fin['body'] || [70, 70, 72])
        atet_groups.each do |cab|
          cab.entities.grep(Sketchup::Group).each do |part|
            role = part.get_attribute(ATTR, 'role').to_s
            part.material = front_roles.include?(role) ? fronts : body
          end
        end
        # the template's scale figure has no place in a client render
        model.entities.grep(Sketchup::ComponentInstance).each { |c| c.hidden = true }
        # the relevé markers (sockets, gas, water) are for the technical sheets, not for the client's picture
        (model.layers['Relevé - réseaux'] || nil)&.visible = false
        model.shadow_info['DisplayShadows'] = true rescue nil
        model.commit_operation
      rescue StandardError
        model.abort_operation
        raise
      end
      view = model.active_view
      (p['views'] || []).each do |v|
        eye    = Geom::Point3d.new(*v['eye'].map { |c| c.to_f.mm })
        target = Geom::Point3d.new(*v['target'].map { |c| c.to_f.mm })
        cam = Sketchup::Camera.new(eye, target, Z_AXIS)
        cam.perspective = true
        cam.fov = (v['fov'] || 65).to_f
        view.camera = cam
        name = "Atet - #{v['name']}"
        page = model.pages[name] || model.pages.add(name)
        page.update
        file = File.join(folder, "#{v['file'] || v['name']}.png")
        view.write_image(filename: file, width: (p['width'] || 1920).to_i, height: (p['height'] || 1080).to_i,
                         antialias: true, transparent: false)
        files << file
      end
      { 'files' => files }
    end

    def self.delete_cabinet(p)
      name  = p['name'].to_s
      found = atet_groups.select { |g| g.name == name }
      raise ArgumentError, "aucun meuble nommé « #{name} »" if found.empty?
      model = Sketchup.active_model
      model.start_operation("Atet : supprimer #{name}", true)
      found.each(&:erase!)
      model.commit_operation
      { 'deleted' => found.size }
    end

    def self.export_model(p)
      path = p['path'].to_s
      raise ArgumentError, 'chemin manquant' if path.empty?
      ext = File.extname(path).downcase
      raise ArgumentError, "format non pris en charge : #{ext}" unless %w[.dwg .dxf].include?(ext)
      raise ArgumentError, 'l’export DWG/DXF nécessite SketchUp Pro' unless Sketchup.is_pro?
      ok = Sketchup.active_model.export(path, false)
      raise "l’export a échoué : #{path}" unless ok
      { 'path' => path }
    end

    # ---------- menu + auto start ----------

    unless file_loaded?(__FILE__)
      menu = UI.menu('Extensions').add_submenu('Atet Connect')
      menu.add_item('Démarrer la liaison Claude') { start }
      menu.add_item('Arrêter la liaison Claude')  { stop }
      menu.add_item('État') do
        UI.messagebox(running? ? "Liaison Claude active (port #{port})" : 'Liaison Claude arrêtée')
      end
      file_loaded(__FILE__)
      start
    end
  end
end
