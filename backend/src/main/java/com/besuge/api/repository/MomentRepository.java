package com.besuge.api.repository;

import com.besuge.api.model.MomentEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface MomentRepository extends JpaRepository<MomentEntity, Long> {
    List<MomentEntity> findByVisibilityOrderByCreatedAtDesc(String visibility);
    List<MomentEntity> findByMoodAndVisibilityOrderByCreatedAtDesc(String mood, String visibility);
}
